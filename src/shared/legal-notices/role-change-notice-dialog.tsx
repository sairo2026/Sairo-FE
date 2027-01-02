"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError } from "@/shared/api/api-error";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { describeApiError, isLegalNoticeItemMismatch } from "@/shared/lib/error-copy";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { legalNoticeQueryKeys, resolveCatalogState, useLegalNoticeCatalog } from "./catalog";
import {
  confirmExistingUserNotice,
  fetchLegalNoticeStatus,
  toConfirmationInput,
} from "./confirmation-port";
import { LEGAL_NOTICE_MODE, getLegalNoticeMode } from "./mode";
import type { LegalNoticeMode } from "./mode";
import { ROLE_CHANGE_NOTICE } from "./notices";

const CONFIRM_FAILURE_COPY = "확인을 처리하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.";

/**
 * ⑥ 기존 이용자에게 다음 로그인 때 한 번 보이는 "계정 역할 변경 안내" 대화상자.
 *
 * 확인 버튼 하나로 받으며 체크박스는 없다. 문구와 확인 값은 서버 카탈로그에서 받고(DOCS 확정본과 같은 버전인데
 * 문구가 다르면 쓰지 않는다), 확인은 단독 호출(POST /api/legal-notices/confirmations)로 기록한다.
 * 안내는 확인 버튼으로만 닫힌다. ESC로 닫으면 확인한 것처럼 보일 수 있기 때문이다.
 *
 * - 서버가 대상이 아니라고(400 NOT_APPLICABLE) 답하면 이미 처리된 계정이므로 그대로 닫는다.
 * - 문구가 바뀌었다고(409 LEGAL_NOTICE_STALE) 답하면 카탈로그를 다시 받아 최신 문구로 다시 확인하게 한다.
 * - SHOW_ONLY에서는 안내만 보여 주고 닫기만 한다. 서버에 확인이 남지 않으며 법적 확인 기록이 아니다.
 * - 카탈로그를 다시 받는 중이거나 재조회가 실패한 동안에는 캐시에 이전 문구가 남아 있어도 확인할 수 없다(fail closed).
 *   불변식: 확인 버튼을 바로 누를 수 있는 상태(문구 확인 완료, 처리 중 아님, 오류 없음)가 아니면 항상 "나중에 다시 확인"
 *   버튼이 있다(조회 중·조회 실패·문구 불일치·확인 처리 중·확인 실패). 기록을 남기지 않고 닫기만 하며, 다음에 화면을
 *   열 때 다시 뜬다. 어떤 조회가 영원히 지연돼도 업무 화면을 막지 않기 위해서다.
 */
export function RoleChangeNoticeDialog({
  isOpen,
  onConfirmed,
  onLater,
  modeOverride,
}: {
  isOpen: boolean;
  onConfirmed: () => void;
  /** 확인을 남기지 않고 닫는다. 문구를 받지 못하거나 확인 처리에 실패했을 때만 버튼이 나온다. */
  onLater?: () => void;
  modeOverride?: LegalNoticeMode;
}) {
  const mode = modeOverride ?? getLegalNoticeMode();
  const showOnly = mode === LEGAL_NOTICE_MODE.SHOW_ONLY;
  const queryClient = useQueryClient();
  // 호스트가 막 새로 받은 카탈로그를 이어서 쓴다. 마운트 직후 같은 요청을 되풀이하지 않는다(그 요청이 지연되면
  // 대화상자가 멈춘 것처럼 보이므로). 문구가 바뀌었다는 409 뒤에는 아래에서 명시적으로 다시 받는다.
  const catalog = useLegalNoticeCatalog({ enabled: isOpen && !showOnly, refetchOnMount: false });
  const [message, setMessage] = useState<string | null>(null);

  const resolved = resolveCatalogState(ROLE_CHANGE_NOTICE, catalog);
  const ready = showOnly ? null : resolved.ready;

  const confirm = useMutation({
    mutationFn: async () => {
      if (!ready) throw new Error("legal notice catalog not ready");
      return confirmExistingUserNotice(toConfirmationInput(ready.item));
    },
    // 응답을 기다리는 사이 로그인이 바뀌었으면 이전 계정의 확인으로 새 계정의 안내를 닫지 않는다.
    onMutate: () => {
      const epoch = readTabPrincipalEpoch("member");
      return () => readTabPrincipalEpoch("member") === epoch;
    },
    onSuccess: (_result, _input, isSameSession) => {
      if (isSameSession()) onConfirmed();
    },
    onError: (error, _input, isSameSession) => {
      if (!isSameSession?.()) return;
      if (error instanceof ApiError && error.status === 400) {
        const notApplicable = error.fieldErrors?.some((item) => item.code === "NOT_APPLICABLE");
        if (notApplicable) {
          onConfirmed();
          return;
        }
      }
      // 문구가 바뀌었거나(409) 항목 코드가 달라(400 itemCode INVALID_VALUE) 화면이 오래된 경우 최신 문구를 다시 받는다.
      if (
        (error instanceof ApiError && error.code === "LEGAL_NOTICE_STALE") ||
        isLegalNoticeItemMismatch(error)
      ) {
        void queryClient.invalidateQueries({ queryKey: legalNoticeQueryKeys.catalog });
      }
      setMessage(describeApiError(error, CONFIRM_FAILURE_COPY));
    },
  });

  const notice = ready ? ready.notice : ROLE_CHANGE_NOTICE;
  const confirmLabel = ready ? ready.item.confirmText : "확인";
  const canConfirm = showOnly || ready !== null;
  const catalogFailure =
    showOnly || resolved.state === "ready" || resolved.state === "loading"
      ? null
      : resolved.state === "error"
        ? `안내 문구를 불러오지 못했습니다. ${describeApiError(catalog.error, CONFIRM_FAILURE_COPY)}`
        : "안내 문구를 지금 확인할 수 없습니다. 잠시 뒤에 다시 시도해 주세요.";
  const loading = !showOnly && resolved.state === "loading";
  const alertCopy = message ?? catalogFailure;
  const canRetry = !showOnly && (resolved.state === "error" || resolved.state === "mismatch");

  function submit() {
    if (!canConfirm) return;
    setMessage(null);
    if (showOnly) {
      onConfirmed();
      return;
    }
    confirm.mutate();
  }

  return (
    <Modal
      isOpen={isOpen}
      title={notice.title}
      size="form"
      onClose={() => undefined}
      footer={
        <>
          {canRetry ? (
            <Button variant="outlined" onClick={() => void catalog.refetch()}>
              다시 시도
            </Button>
          ) : null}
          {onLater && !(canConfirm && !confirm.isPending && !alertCopy) ? (
            <Button variant="cancel" onClick={onLater}>
              나중에 다시 확인
            </Button>
          ) : null}
          <Button isLoading={confirm.isPending} disabled={!canConfirm} onClick={submit}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p>{notice.body}</p>
        {loading ? (
          <p role="status" className="text-caption text-ink-2">
            안내 문구를 확인하는 중입니다.
          </p>
        ) : null}
        {alertCopy ? (
          <p role="alert" className="text-caption text-danger">
            {alertCopy}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/**
 * 로그인한 사무소 화면 틀 안에서 ⑥을 띄운다. 서버 상태(legalNoticePending)가 true이고 안내 문구를 확인할 수 있을 때만
 * 열리며, 문구나 상태를 받지 못하면 화면을 막지 않는다(조용히 건너뛰고 다음 화면에서 다시 확인한다).
 */
export function RoleChangeNoticeHost() {
  const mode = getLegalNoticeMode();
  const enabled = mode === LEGAL_NOTICE_MODE.CONFIRM_REQUIRED;
  const queryClient = useQueryClient();
  const [dismissed, setDismissed] = useState(false);
  const [opened, setOpened] = useState(false);
  const status = useQuery({
    queryKey: legalNoticeQueryKeys.status,
    queryFn: ({ signal }) => fetchLegalNoticeStatus(undefined, signal),
    enabled,
    // 화면에 들어올 때마다 새로 받는다. 기본 유효기간 때문에 "나중에 다시 확인"으로 닫은 뒤 다시 들어왔을 때
    // 조회가 생략되어 안내가 열리지 않는 일이 없게 한다.
    staleTime: 0,
  });
  // 이 화면이 열린 뒤 새로 받은 상태만 믿는다. 캐시에 남은 이전 값(다른 계정 포함)이나 조회 실패 뒤의 값으로는 열지
  // 않는다. 상태를 알 수 없으면 업무 화면을 막지 않는다.
  const pending =
    status.isFetchedAfterMount && !status.isError && status.data?.legalNoticePending === true;
  const catalog = useLegalNoticeCatalog({ enabled: enabled && (pending || opened) });
  // 처음 열 때는 카탈로그도 이 화면에서 새로 받아 확인할 수 있어야 한다(캐시만으로, 재조회 중·실패 상태로는 열지
  // 않는다). 한 번 열린 뒤의 재조회 중·실패는 대화상자 안에서 다룬다(확인 비활성, 다시 시도, 나중에 다시 확인).
  const freshReady =
    pending &&
    catalog.isFetchedAfterMount &&
    resolveCatalogState(ROLE_CHANGE_NOTICE, catalog).state === "ready";
  if (freshReady && !opened) setOpened(true);

  if (!enabled || !opened) return null;
  return (
    <RoleChangeNoticeDialog
      isOpen={!dismissed}
      onLater={() => setDismissed(true)}
      onConfirmed={() => {
        setDismissed(true);
        queryClient.setQueryData(legalNoticeQueryKeys.status, {
          ...status.data,
          legalNoticePending: false,
          routes: status.data?.routes ?? [],
        });
      }}
    />
  );
}
