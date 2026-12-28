"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { OpsStepUpDialog } from "../../components/common/ops-step-up-dialog";
import { useOpsSession } from "../../model/ops-session";
import { OperatorMeSchema } from "../../model/operator-me";
import { OfficeDetailWireSchema } from "../api/wire";
import { ApiError } from "@/shared/api/api-error";
import { apiFetch } from "@/shared/api/client";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { formatSeoulDateTime } from "@/shared/lib/format";

export function OfficeBillingAccess({
  officeId,
  name,
  approved,
  internalTest,
}: {
  officeId: number;
  name: string;
  approved: boolean;
  internalTest: boolean;
}) {
  const { operatorId } = useOpsSession();
  const [stepUp, setStepUp] = useState(false);
  const path = `/api/ops/billing/live-billing-offices/${officeId}`;
  const schema = z
    .object({
      officeId: z.literal(officeId),
      officeName: z.string().min(1),
      open: z.boolean(),
      allowedByEnvironment: z.boolean(),
      firstPaymentCompleted: z.boolean(),
      lastAction: z.enum(["OPEN", "CLOSE"]).nullish(),
      recordedAt: z.iso.datetime({ offset: true }).nullish(),
    })
    .refine((value) => value.open === (value.lastAction === "OPEN"));
  type Status = z.infer<typeof schema>;
  const [current, setCurrent] = useState<Status>();
  const [reason, setReason] = useState("");
  const [review, setReview] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const running = useRef(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  const action = current?.open ? "닫기" : "개방";
  const canEdit =
    current &&
    (current.open ||
      (approved && (internalTest ? current.allowedByEnvironment : !current.allowedByEnvironment)));
  const paidClose = current?.open && current.firstPaymentCompleted;
  const trimmed = reason.trim();
  function resetReview() {
    setReview(false);
    setConfirmed(false);
  }
  async function check(save = false) {
    if (
      running.current ||
      (save && (!review || !canEdit || !trimmed || trimmed.length > 500 || !confirmed))
    )
      return;
    running.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    const controller = new AbortController();
    active.current = controller;
    const guard = {
      signal: controller.signal,
      retry: false,
      cache: "no-store",
      skipAuthEvents: true,
      skipStepUp: true,
    } as const;
    const options = { ...guard, schema };
    let sent = false;
    let verifying = false;
    try {
      const before = await apiFetch(path, options);
      if (before.officeName !== name) {
        setCurrent(undefined);
        setReason("");
        setError("사무소 정보가 다릅니다. 상세 화면을 새로고침해 대상을 다시 확인하세요.");
        return;
      }
      if (!save || !current) {
        setCurrent(before);
        return;
      }
      if (
        before.open !== current.open ||
        before.allowedByEnvironment !== current.allowedByEnvironment ||
        before.firstPaymentCompleted !== current.firstPaymentCompleted ||
        before.recordedAt !== current.recordedAt ||
        before.lastAction !== current.lastAction ||
        before.officeName !== current.officeName
      ) {
        setCurrent(before);
        setError("사무소 상태가 변경됐습니다. 최신 상태를 확인한 다음 다시 검토해 주세요.");
        return;
      }
      const [office, operator] = await Promise.all([
        apiFetch(`/api/ops/offices/${officeId}`, { ...guard, schema: OfficeDetailWireSchema }),
        apiFetch("/api/ops/me", { ...guard, schema: OperatorMeSchema }),
      ]);
      if (
        operator.operatorId !== operatorId ||
        !operator.roles.includes("BILLING") ||
        office.officeId !== officeId ||
        !!office.internalTest !== internalTest ||
        office.name !== name ||
        (!before.open && office.registrationStatus !== "APPROVED")
      ) {
        setCurrent(undefined);
        setReason("");
        setError("운영자 권한 또는 사무소 정보가 바뀌었습니다. 새로고침한 뒤 다시 확인하세요.");
        return;
      }
      if (controller.signal.aborted) return;
      sent = true;
      const result = await apiFetch(path + (before.open ? "/close" : "/open"), {
        ...options,
        method: "POST",
        body: paidClose
          ? { reason: trimmed, confirmOpenPaidSubscription: true }
          : { reason: trimmed },
      });
      verifying = true;
      const latest = await apiFetch(path, options);
      if (
        !result.recordedAt ||
        result.officeName !== before.officeName ||
        latest.officeName !== before.officeName ||
        result.open === before.open ||
        latest.open !== result.open ||
        latest.recordedAt !== result.recordedAt
      ) {
        throw new Error("Office state changed");
      }
      setCurrent(latest);
      setReason("");
      setNotice(
        latest.open
          ? "이 사무소의 개별 실결제 설정을 열었습니다. 결제 전 구독 상태와 동의를 확인하세요."
          : "이 사무소의 개별 개방 설정을 닫았습니다.",
      );
    } catch (e) {
      setCurrent(undefined);
      if (!verifying && e instanceof ApiError && e.isStepUpRequired) {
        setStepUp(true);
      } else if (
        !verifying &&
        sent &&
        e instanceof ApiError &&
        (e.status === 400 || e.status === 422)
      ) {
        setError(
          "요청이 거절됐습니다. 상태를 다시 조회하고 사유를 500자 이내의 일반 텍스트로 수정하세요.",
        );
      } else if (!verifying && e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        setReason("");
        setError(
          "결제 담당 권한과 최근 5분 이내 재인증이 필요합니다. 다시 인증한 후 현재 상태를 조회하세요.",
        );
      } else if (!verifying && e instanceof ApiError && e.status === 409) {
        setError("변경할 수 없는 상태입니다. 폐업 여부와 다른 운영자의 처리 결과를 확인하세요.");
      } else {
        setError(
          sent
            ? "변경 결과를 확인하지 못했습니다. 요청을 반복하지 말고 상태와 운영 이력을 먼저 확인하세요."
            : "개별 실결제 상태를 확인하지 못했습니다. 사무소와 접근 권한을 확인한 뒤 다시 조회하세요.",
        );
      }
    } finally {
      running.current = false;
      setBusy(false);
      resetReview();
    }
  }

  return (
    <Card title="사무소별 실결제" tone="flat">
      {internalTest && (
        <p className="mb-3 text-body font-semibold">
          내부 시험 사무소입니다. 실결제에는 이 사무소의 별도 결제 허용과 개별 개방이 모두
          필요합니다.
        </p>
      )}
      <div className="flex flex-col gap-3 text-body">
        <p>
          이 사무소의 카드 등록과 수동 결제 설정입니다. 실제 결제 가능 여부는 전체 결제 설정과 구독
          상태, 동의에 따라 달라집니다. 자동 청구와 프로모션 자격은 별도입니다.
        </p>
        <Button type="button" className="self-start" disabled={busy} onClick={() => void check()}>
          실결제 상태 조회
        </Button>
        {current && (
          <>
            <p>
              개별 개방 {current.open ? "열림" : "닫힘"} ·{" "}
              {internalTest ? "별도 결제 허용" : "환경 설정"}{" "}
              {current.allowedByEnvironment ? "허용" : "미허용"} · 닫기 추가 확인{" "}
              {current.firstPaymentCompleted ? "필요" : "불필요"}
            </p>
            {current.recordedAt && <p>마지막 변경 {formatSeoulDateTime(current.recordedAt)}</p>}
            {internalTest && !current.allowedByEnvironment && (
              <p>이 사무소에 대한 별도 결제 허용이 없어 수동 결제를 사용할 수 없습니다.</p>
            )}
            {internalTest && current.open && (
              <p>개별 개방을 닫으면 이 내부 시험 사무소의 수동 결제가 중단됩니다.</p>
            )}
            {!internalTest && current.allowedByEnvironment && (
              <p>환경 설정으로 허용돼 있어 개별 개방을 닫아도 수동 결제가 가능할 수 있습니다.</p>
            )}
            {!approved && !current.open && <p>인증이 완료된 사무소에서만 개방할 수 있습니다.</p>}
            {canEdit && !review && (
              <>
                <TextAreaField
                  label="변경 사유"
                  value={reason}
                  onValueChange={setReason}
                  maxLength={500}
                  disabled={busy}
                  hint="승인 근거를 입력하세요. 감사 기록에 남으므로 카드 정보나 개인정보는 넣지 마세요."
                />
                <Button
                  type="button"
                  className="self-start"
                  disabled={!trimmed || trimmed.length > 500 || busy}
                  onClick={() => setReview(true)}
                >
                  {action} 검토
                </Button>
              </>
            )}
            {canEdit && review && (
              <div className="flex flex-col gap-3 rounded-control border border-line p-4">
                <p>
                  {name} (사무소 ID {officeId}) · {action}
                </p>
                <p className="break-words">{trimmed}</p>
                <p>최근 5분 이내 재인증이 필요합니다. 이 작업으로 카드가 청구되지는 않습니다.</p>
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    disabled={busy}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  {paidClose
                    ? "개별 개방을 닫으면 연체 시 수동 재결제와 카드 재등록이 제한될 수 있음을 확인했습니다."
                    : "대상 사무소와 변경 승인 근거를 확인했습니다."}
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" disabled={busy} onClick={resetReview}>
                    취소
                  </Button>
                  <Button
                    type="button"
                    disabled={!confirmed || busy}
                    onClick={() => void check(true)}
                  >
                    {action} 확정
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </div>
      {stepUp && (
        <OpsStepUpDialog
          expectedOperatorId={operatorId}
          onCancel={() => {
            setStepUp(false);
            setReason("");
            setError("재인증을 취소했습니다. 현재 상태를 다시 조회하세요.");
          }}
          onSuccess={() => {
            setStepUp(false);
            setReason("");
            setNotice("재인증했습니다. 실결제 상태를 다시 조회하고 변경 내용을 새로 확인하세요.");
          }}
        />
      )}
    </Card>
  );
}
