"use client";

import { useMutation, useQueryClient, useIsMutating } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { propertyKeys } from "@/features/property/hooks/property-queries";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { TextLink } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { useApprovedMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import {
  activationKey,
  activateProperties,
  type ActivationInput,
  type ActivationResult,
  type ActivationPage,
} from "../api/property-activation.api";
import type { ImportBatchDetail } from "../api/wire";
import { useCanActivateImported } from "../hooks/use-staff-activation";
import {
  ACTIVATION_STATUS_TEXT,
  STAFF_MANAGER_CHECK_TEXT,
  UNRESOLVED_MANAGER_TEXT,
  activationResultText,
  isActivationEditDenied,
} from "../model/labels";
import { ActivateAllDrafts, DraftManager } from "./activate-all-drafts";
import { useActivationPage } from "./import-execution-options";
import { PropertyActivationJob, useActivationJob } from "./property-activation-job";
import { UndoActivation } from "./undo-activation";

export function PropertyActivationPanel({
  batch,
  isLocked,
}: {
  batch: ImportBatchDetail;
  isLocked: boolean;
}) {
  const { context, isReadOnly } = useOfficeAccess();
  const canActivate = useCanActivateImported(
    context.officeId === batch.officeId &&
      batch.targetType === "PROPERTY" &&
      ["COMPLETED", "FAILED"].includes(batch.status),
  );
  if (!canActivate) return null;
  return (
    <div className="grid gap-6">
      <PropertyActivationJob
        scope={{ batchId: batch.batchId }}
        enabled
        isLocked={isLocked || isReadOnly}
      />
      <Activation
        key={`${batch.officeId}:${batch.batchId}:${batch.version}:${readTabPrincipalEpoch("member")}`}
        batchId={batch.batchId}
        officeId={batch.officeId}
        locked={isLocked || isReadOnly}
      />
    </div>
  );
}

/** 이름을 찾지 못하면 아무것도 덧붙이지 않는다. 안내 문장에 담당자라는 말이 이미 있다. */
function ManagerName({ membershipId }: { membershipId: number }) {
  const members = useApprovedMembers();
  const name = members.data?.find((item) => item.membershipId === membershipId)?.displayName;
  return name ? <> 담당자: {name}</> : null;
}

type Review = { page: ActivationPage; items: ActivationInput[]; result: ActivationResult };
type Selection = Record<number, { version: number; address: string }>;
function Activation({
  batchId,
  officeId,
  locked,
}: {
  batchId: number;
  officeId: number;
  locked: boolean;
}) {
  const { role } = useOfficeAccess();
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(25);
  const client = useQueryClient();
  const query = useActivationPage(batchId, true, page, size);
  const data = query.data;
  // 서버가 전체를 맡는 기능이 켜졌거나 아직 확인하지 못했으면 화면이 100건씩 나눠 보내는 전체 등록은 시작하지 않는다.
  const jobs = useActivationJob({ batchId }, true).query;
  const key = activationKey(officeId, batchId);
  const [selected, setSelected] = useState<Selection>({});
  const [manager, setManager] = useState<number>();
  const [unresolvedManager, setUnresolvedManager] = useState<number>();
  const [review, setReview] = useState<Review>();
  const [report, setReport] = useState<ActivationResult>();
  const [message, setMessage] = useState<string>();
  const writing = useRef(false);
  const pending = useIsMutating({ mutationKey: key }) > 0;
  const change = useMutation({
    mutationKey: key,
    retry: false,
    mutationFn: ({
      items,
      confirm,
    }: {
      items: ActivationInput[];
      confirm: boolean;
      page: ActivationPage;
    }) => activateProperties(batchId, items, confirm),
    onSuccess: (result, request) => {
      const denied = result.items.filter(isActivationEditDenied);
      if (denied.length > 0) {
        // 담당자를 바꿔 보내도 결과가 같으므로 선택에서 뺀다. 나머지는 그대로 이어서 등록한다.
        setSelected((current) => {
          const next = { ...current };
          for (const item of denied) delete next[item.propertyId];
          return next;
        });
      }
      if (!request.confirm) {
        setReview({ page: request.page, items: request.items, result });
        return;
      }
      setReport(result);
      const success = result.items.filter((i) =>
        ["ACTIVATED", "ALREADY_ACTIVE"].includes(i.status),
      );
      setSelected((current) => {
        const next = { ...current };
        for (const item of success) delete next[item.propertyId];
        return next;
      });
    },
    onError: (_, request) => {
      setMessage(
        request.confirm
          ? "등록 결과가 확인되지 않았습니다. 다시 보내기 전에 최신 매물 상태를 확인해 주세요."
          : "미리보기를 확인하지 못했습니다. 입력과 권한을 확인하고 다시 시도해 주세요.",
      );
    },
    onSettled: async (_result, _error, request) => {
      try {
        if (request.confirm) {
          setReview(undefined);
          // 서버는 한 건씩 처리하므로 실패 응답에도 일부가 이미 저장됐을 수 있다.
          await Promise.all([
            client.invalidateQueries({ queryKey: key }),
            client.invalidateQueries({ queryKey: propertyKeys.all }),
          ]);
        }
      } finally {
        writing.current = false;
      }
    },
  });

  const summary = (review && review.page === data ? review.result : undefined) ?? report;
  // 등록 결과는 목록을 다시 읽지 못해도 그대로 보인다. 전체 처리도 진행 상태를 잃지 않도록 항상 같은 자리에 둔다.
  function frame(body: ReactNode) {
    return (
      <Card title="가져온 매물 등록 상태">
        <div className="grid gap-4">
          {message ? <FormAlert>{message}</FormAlert> : null}
          {summary ? (
            <FormNotice>
              {summary.confirmed
                ? `활성 등록 완료 ${summary.items.filter((i) => i.status === "ACTIVATED").length}건 · 이미 활성 ${summary.items.filter((i) => i.status === "ALREADY_ACTIVE").length}건 · 확인 필요 ${summary.items.filter((i) => !["ACTIVATED", "ALREADY_ACTIVE"].includes(i.status)).length}건`
                : `미리보기 · 활성 등록 가능 ${summary.items.filter((i) => i.status === "READY").length}건 · 제외 ${summary.items.filter((i) => i.status !== "READY").length}건`}
            </FormNotice>
          ) : null}
          <ActivateAllDrafts
            batchId={batchId}
            officeId={officeId}
            draftCount={data?.draftCount ?? 0}
            isOffered={
              !locked &&
              jobs.data === null &&
              !!data &&
              data.draftCount > 0 &&
              data.totalElements > data.size
            }
            isBlocked={locked}
            isListFailed={query.isError}
          />
          {body}
        </div>
      </Card>
    );
  }

  if (data === null)
    return frame(
      <FormNotice>
        {role === "DEPUTY"
          ? "가져온 매물의 주소와 담당자는 대표에게 확인을 요청해 주세요."
          : "매물 목록에서 가져온 매물의 주소와 담당자를 확인해 주세요."}
      </FormNotice>,
    );
  if (query.isError)
    return frame(
      <FormAlert>
        매물 상태를 확인하지 못했습니다. 권한과 연결을 확인해 주세요.
        <Button variant="outlined" onClick={() => void query.refetch()}>
          매물 상태 다시 확인
        </Button>
      </FormAlert>,
    );
  if (!data) return frame(<p role="status">매물 상태를 확인하고 있습니다.</p>);

  const disabled = locked || query.isFetching || pending;
  const drafts = data.items.filter((row) => row.registrationStage === "DRAFT");
  const chosen = drafts.filter((row) => selected[row.propertyId]?.version === row.version);
  const managerId = manager ?? data.defaultManagingMembershipId;
  const preview = review?.page === data ? review : undefined;
  const ready =
    preview?.items.filter((input) =>
      preview.result.items.some((i) => i.propertyId === input.propertyId && i.status === "READY"),
    ) ?? [];
  const items: ActivationInput[] = chosen.map((row) => {
    const address = selected[row.propertyId]?.address.trim();
    // 담당자를 찾지 못한 매물에는 따로 고른 사람만 넣는다. 기본 담당자를 넣으면 다른 직원의 매물이 넘어간다.
    const assignee = row.managerIssue ? unresolvedManager : managerId;
    return {
      propertyId: row.propertyId,
      version: row.version,
      ...(!row.address && address ? { address } : {}),
      ...((row.managingMembershipId === null || row.managingMembershipId === undefined) && assignee
        ? { managingMembershipId: assignee }
        : {}),
    };
  });
  function edit(next: Selection) {
    setReview(undefined);
    setSelected(next);
    setMessage(undefined);
    setReport(undefined);
  }
  function run(confirm: boolean) {
    const targets = confirm ? ready : items;
    if (disabled || writing.current || !targets.length || !data) return;
    writing.current = true;
    setReview(undefined);
    setReport(undefined);
    setMessage(undefined);
    change.mutate({ items: targets, confirm, page: data });
  }
  const navigate = (next: number, nextSize = size) => {
    edit({});
    // 앞 쪽에서 고른 사람이 다음 쪽의 다른 매물에 저절로 들어가지 않게 한다.
    setManager(undefined);
    setUnresolvedManager(undefined);
    setPage(next);
    setSize(nextSize);
  };
  return frame(
    <>
      <p role="status">
        활성 등록 {data.activeCount}건 · 임시저장 {data.draftCount}건
      </p>
      <p className="text-caption text-ink-2">
        주소와 담당자가 모두 확인된 매물만 사무소에서 사용할 수 있습니다. 기존 주소와 담당자는
        유지되며 외부에 공개되지 않습니다.
      </p>
      {drafts.length && !locked ? (
        <>
          <p className="text-caption text-ink-2">
            지금 보는 쪽에서만 최대 100건을 선택합니다. 쪽을 바꾸면 선택과 입력 내용이 초기화됩니다.
            실제 주소를 모르면 빈칸으로 남겨 주세요.
          </p>
          {drafts.some((row) => !row.managingMembershipId && !row.managerIssue) ? (
            <DraftManager
              label="담당자가 없는 매물에 지정할 담당자"
              owner={data.defaultManagingMembershipId}
              value={managerId}
              disabled={disabled}
              onChange={(id) => {
                edit(selected);
                setManager(id);
              }}
            />
          ) : null}
          {drafts.some((row) => !row.managingMembershipId && row.managerIssue) ? (
            role === "DEPUTY" ? (
              <p className="text-caption text-ink-2">
                파일에 적힌 담당자를 찾지 못한 매물은 대표에게 담당자를 정해 달라고 요청해 주세요.
              </p>
            ) : (
              <DraftManager
                label="파일의 담당자를 찾지 못한 매물에 지정할 담당자"
                value={unresolvedManager}
                disabled={disabled}
                onChange={(id) => {
                  edit(selected);
                  setUnresolvedManager(id);
                }}
              />
            )
          ) : null}
          <Checkbox
            label="이 페이지 임시저장 매물 전체 선택"
            disabled={disabled}
            checked={chosen.length === drafts.length}
            onCheckedChange={(checked) =>
              edit(
                checked
                  ? Object.fromEntries(
                      drafts.map((row) => [
                        row.propertyId,
                        selected[row.propertyId]?.version === row.version
                          ? (selected[row.propertyId] ?? { version: row.version, address: "" })
                          : { version: row.version, address: "" },
                      ]),
                    )
                  : {},
              )
            }
          />
        </>
      ) : null}
      <ul className="grid gap-3">
        {data.items.map((row) => {
          const id = row.propertyId;
          const input = selected[id]?.version === row.version ? selected[id] : undefined;
          const result = summary?.items.find((i) => i.propertyId === id);
          return (
            <li key={id} className="grid gap-2 rounded-card-flat border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {row.registrationStage === "DRAFT" && !locked ? (
                  <Checkbox
                    label={row.name}
                    checked={!!input}
                    disabled={disabled}
                    onCheckedChange={(checked) => {
                      const next = { ...selected };
                      if (checked) next[id] = { version: row.version, address: "" };
                      else delete next[id];
                      edit(next);
                    }}
                  />
                ) : (
                  <span>{row.name}</span>
                )}
                {role === "DEPUTY" ? null : (
                  <TextLink href={`/properties/${id}`}>매물 상세</TextLink>
                )}
              </div>
              <span className="text-caption text-ink-2">
                {row.address || "주소 미입력"} ·{" "}
                {row.registrationStage === "ACTIVE"
                  ? "활성 등록"
                  : !row.managingMembershipId && row.managerIssue
                    ? UNRESOLVED_MANAGER_TEXT
                    : row.reason === "MANAGER_UNAVAILABLE" &&
                        role !== "OWNER" &&
                        row.managingMembershipId
                      ? STAFF_MANAGER_CHECK_TEXT
                      : (ACTIVATION_STATUS_TEXT[row.reason ?? ""] ?? "임시저장")}
              </span>
              {input && !row.address && row.registrationStage === "DRAFT" && !locked ? (
                <TextField
                  label={row.name + " 주소"}
                  value={input.address}
                  maxLength={200}
                  autoComplete="off"
                  disabled={disabled}
                  onValueChange={(address) => edit({ ...selected, [id]: { ...input, address } })}
                />
              ) : null}
              {result ? (
                <span className="text-caption">
                  {activationResultText(result)}
                  {isActivationEditDenied(result) && row.managingMembershipId ? (
                    <ManagerName membershipId={row.managingMembershipId} />
                  ) : null}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <UndoActivation
        key={`${data.page}:${data.size}`}
        batchId={batchId}
        officeId={officeId}
        rows={locked ? [] : data.items.filter((row) => row.undoable === true)}
        disabled={disabled}
      />
      {!locked && drafts.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outlined"
            disabled={disabled || !items.length}
            onClick={() => run(false)}
          >
            선택한 매물 미리보기
          </Button>
          {ready.length ? (
            <Button disabled={disabled} onClick={() => run(true)}>
              확인한 {ready.length}건 활성 등록
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <SelectField
          label="페이지당 매물 수"
          disabled={query.isFetching || pending}
          value={String(size)}
          options={[25, 50, 100].map((n) => ({ value: String(n), label: n + "건" }))}
          onValueChange={(next) => navigate(0, Number(next))}
        />
        <Button
          variant="outlined"
          disabled={pending || query.isFetching || page === 0}
          onClick={() => navigate(page - 1)}
        >
          이전 매물
        </Button>
        <span>{page + 1}쪽</span>
        <Button
          variant="outlined"
          disabled={pending || query.isFetching || !data.hasNext}
          onClick={() => navigate(page + 1)}
        >
          다음 매물
        </Button>
        <Button
          variant="outlined"
          disabled={pending || query.isFetching}
          onClick={() => {
            setReview(undefined);
            void query.refetch();
          }}
        >
          매물 상태 다시 확인
        </Button>
      </div>
    </>,
  );
}
