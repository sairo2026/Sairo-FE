"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";
import { AUTH_ROUTES } from "@/features/auth/model/routes";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { DataTable } from "@/shared/components/ui/data-table";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { TextField } from "@/shared/components/ui/text-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { announceSessionChange } from "@/shared/session/session-broadcast";
import { OpsScreen } from "../components/common/ops-screen";
import { describeOpsError } from "../model/ops-errors";
import { useOpsSession } from "../model/ops-session";
import {
  TRUSTED_DEVICE_LABEL_MAX,
  TRUSTED_DEVICE_POLICY,
  clearTrustedDeviceHint,
  trustedDeviceDurationCopy,
  useTrustedDeviceActions,
  useTrustedDevices,
} from "./trusted-device-api";
import type { TrustedDevice } from "./trusted-device-api";

const ENROLL_ERROR_COPY = `신뢰 기기를 등록하지 못했습니다. 이미 이 기기가 등록되어 있거나 등록 가능한 기기 ${TRUSTED_DEVICE_POLICY.maxDevices}대를 모두 사용 중일 수 있습니다.`;

type Pending = { kind: "one"; device: TrustedDevice } | { kind: "all" } | null;

/** 운영자 본인의 신뢰 기기 관리 화면. 서버가 기능을 열지 않으면 안내만 보이고 아무 요청도 만들지 않는다. */
export function TrustedDeviceScreen() {
  const session = useOpsSession();
  const router = useRouter();
  const queryClient = useQueryClient();
  // 서버가 세션을 끝낸 뒤에는 목록을 다시 읽지 않는다. 비운 조회가 다시 요청되면 만료로 보여 로그인 화면이 가려진다.
  const [isEnding, setIsEnding] = useState(false);
  // 서버가 기능을 켜지 않았으면(me의 trustedDeviceEnabled가 없거나 false) 어떤 요청도 보내지 않는다.
  const isFeatureOn = session.trustedDeviceEnabled === true;
  const query = useTrustedDevices(session.operatorId, isFeatureOn && !isEnding);
  const actions = useTrustedDeviceActions(session.operatorId);
  const [label, setLabel] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, setPending] = useState<Pending>(null);

  const state = query.data;
  const devices = state?.available ? state.devices : [];
  const hasCurrent = devices.some((device) => device.current);

  function endSessionHere() {
    // 서버가 이 기기의 세션을 끝냈다. 다른 탭에도 알리고 남은 조회 결과를 모두 지운 뒤 로그인 화면으로 보낸다.
    setIsEnding(true);
    clearTrustedDeviceHint();
    announceSessionChange({ type: "signed-out", scope: "operator" });
    queryClient.clear();
    router.replace(AUTH_ROUTES.opsLogin);
  }

  async function enroll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actions.enroll.isPending) return;
    const trimmed = label.trim();
    if (trimmed.length === 0) return setFieldError("기기 이름을 입력해 주세요.");
    if (trimmed.length > TRUSTED_DEVICE_LABEL_MAX) {
      return setFieldError(`기기 이름은 ${TRUSTED_DEVICE_LABEL_MAX}자 이하로 입력해 주세요.`);
    }
    setFieldError(undefined);
    setNotice(null);
    try {
      await actions.enroll.mutateAsync(trimmed);
      setLabel("");
      setNotice({ tone: "ok", text: "이 기기를 신뢰 기기로 등록했습니다." });
    } catch (error) {
      setNotice({ tone: "error", text: describeOpsError(error, ENROLL_ERROR_COPY) });
    }
  }

  async function confirmRevoke() {
    const target = pending;
    if (!target) return;
    setNotice(null);
    try {
      if (target.kind === "all") {
        await actions.revokeAll.mutateAsync();
        endSessionHere();
        return;
      }
      await actions.revoke.mutateAsync(target.device.id);
      if (target.device.current) {
        endSessionHere();
        return;
      }
      await actions.refresh();
      setNotice({ tone: "ok", text: "선택한 기기의 신뢰를 해제했습니다." });
    } catch (error) {
      setNotice({
        tone: "error",
        text: describeOpsError(error, "신뢰 기기를 해제하지 못했습니다."),
      });
      void actions.refresh();
    }
    setPending(null);
  }

  const isRevoking = actions.revoke.isPending || actions.revokeAll.isPending;

  return (
    <OpsScreen
      title="내 보안"
      description={`신뢰 기기로 등록한 브라우저는 ${trustedDeviceDurationCopy()}`}
      roles={[]}
    >
      {notice ? (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          className={
            notice.tone === "error" ? "text-caption text-danger" : "text-caption text-ink-2"
          }
        >
          {notice.text}
        </p>
      ) : null}

      {!isFeatureOn || (state && !state.available) ? (
        <p role="status" className="text-caption text-ink-2">
          신뢰 기기 기능은 아직 열려 있지 않습니다. 열리면 이 화면에서 등록할 수 있습니다.
        </p>
      ) : (
        <>
          {state?.available && !hasCurrent ? (
            <form
              onSubmit={(event) => void enroll(event)}
              noValidate
              className="flex max-w-xl flex-col gap-3"
            >
              <p className="text-caption text-ink-2">
                개인이 사용하는 기기에서만 등록하세요. 등록하려면 5분 이내 재인증이 필요하고 등록
                기록은 감사 로그에 남습니다.
              </p>
              <TextField
                label="기기 이름"
                name="label"
                value={label}
                onValueChange={(value) => {
                  setLabel(value);
                  setFieldError(undefined);
                }}
                autoComplete="off"
                disabled={actions.enroll.isPending}
                hint={`예: 사무실 PC. 최대 ${TRUSTED_DEVICE_LABEL_MAX}자까지 입력할 수 있습니다.`}
                error={fieldError}
                size="form"
              />
              <div>
                <Button type="submit" isLoading={actions.enroll.isPending}>
                  이 기기 신뢰하기
                </Button>
              </div>
            </form>
          ) : null}

          <DataTable<TrustedDevice>
            caption="신뢰 기기 목록"
            rows={devices}
            totalCount={devices.length}
            page={0}
            pageSize={100}
            onPageChange={() => undefined}
            onPageSizeChange={() => undefined}
            getRowId={(row) => row.id}
            isLoading={query.isPending}
            errorMessage={
              query.isError
                ? describeOpsError(query.error, "신뢰 기기를 불러오지 못했습니다.")
                : undefined
            }
            onRetry={() => void query.refetch()}
            emptyMessage="등록된 신뢰 기기가 없습니다."
            columns={[
              {
                key: "label",
                header: "기기",
                render: (row) => (
                  <span className="flex items-center gap-2">
                    {row.label}
                    {row.current ? <Badge tone="teal">이 기기</Badge> : null}
                  </span>
                ),
              },
              {
                key: "createdAt",
                header: "등록",
                render: (row) => formatSeoulDateTime(row.createdAt),
              },
              {
                key: "lastActiveAt",
                header: "마지막 사용",
                render: (row) => formatSeoulDateTime(row.lastActiveAt),
              },
              {
                key: "expiresAt",
                header: "최대 만료",
                render: (row) => formatSeoulDateTime(row.expiresAt),
              },
              {
                key: "actions",
                header: "관리",
                render: (row) => (
                  <Button
                    variant="cancel"
                    size="action"
                    onClick={() => setPending({ kind: "one", device: row })}
                    aria-label={`${row.label} 신뢰 해제`}
                  >
                    해제
                  </Button>
                ),
              },
            ]}
          />

          {devices.length > 0 ? (
            <div>
              <Button variant="cancel" onClick={() => setPending({ kind: "all" })}>
                모든 기기 신뢰 해제
              </Button>
            </div>
          ) : null}
        </>
      )}

      <ConfirmDialog
        isOpen={pending !== null}
        title={
          pending?.kind === "all" ? "모든 신뢰 기기를 해제할까요?" : "이 기기의 신뢰를 해제할까요?"
        }
        message={
          pending?.kind === "all"
            ? "모든 기기에서 로그아웃되고 이 화면도 로그인 화면으로 이동합니다."
            : pending?.kind === "one" && pending.device.current
              ? "지금 사용 중인 기기입니다. 해제하면 바로 로그아웃됩니다."
              : "해제한 기기는 다음 접속 때 다시 로그인해야 합니다."
        }
        confirmLabel="해제"
        isPending={isRevoking}
        onConfirm={() => void confirmRevoke()}
        onCancel={() => {
          if (!isRevoking) setPending(null);
        }}
      />
    </OpsScreen>
  );
}
