"use client";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/shared/api/client";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { TextField } from "@/shared/components/ui/text-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { OpsStepUpDialog } from "../components/common/ops-step-up-dialog";
import { useOpsSession } from "../model/ops-session";
import {
  invitationSchema,
  readPending,
  isCurrent,
  submitInternalDecision,
} from "./internal-test-api";
import type { Decision, ReviewItem } from "./internal-test-api";

const action = { invite: "사전 초대", approve: "승인", reject: "반려" };
const states = {
  INVITED: "신청 가능",
  EXPIRED: "초대 만료",
  PENDING_REVIEW: "심사 대기",
  APPROVED: "승인",
  REJECTED: "반려",
};
function memberId(text: string) {
  return /^[1-9][0-9]{0,15}$/.test(text) ? Number(text) : 0;
}

export function InternalTestPanel() {
  const { operatorId, roles } = useOpsSession();
  return roles.includes("REVIEW") ? <Panel key={operatorId} operatorId={operatorId} /> : null;
}

function Panel({ operatorId }: { operatorId: number }) {
  const [items, setItems] = useState<ReviewItem[]>();
  const [owner, setOwner] = useState("");
  const [staff, setStaff] = useState("");
  const [officeName, setOfficeName] = useState("");
  const [decision, setDecision] = useState<Decision>();
  const [confirmed, setConfirmed] = useState(false);
  const [stepUp, setStepUp] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  const invitation = invitationSchema.safeParse({
    applicantUserId: memberId(owner),
    ...(staff ? { staffUserId: memberId(staff) } : {}),
    officeName: officeName.trim(),
  });
  const target =
    decision?.kind === "invite"
      ? decision.target
      : decision
        ? { ...decision.item, officeName: decision.item.application.officeName }
        : null;
  function clear() {
    setDecision(undefined);
    setConfirmed(false);
    setOwner("");
    setStaff("");
    setOfficeName("");
  }
  async function run(change?: Decision) {
    if (running.current || (change && (!confirmed || change !== decision))) return;
    const controller = new AbortController();
    const { signal } = controller;
    running.current = controller;
    setBusy(true);
    setProblem("");
    setNotice("");
    let sent = false;
    try {
      const fresh = await readPending(operatorId, signal);
      if (signal.aborted) return;
      if (!change) {
        setItems(fresh);
        return;
      }
      if (!isCurrent(change, fresh)) {
        setItems(fresh);
        setProblem("대기 목록이 바뀌었거나 지정한 회원의 신청이 있습니다. 최신 신청을 확인하세요.");
        return;
      }
      sent = true;
      const result = await submitInternalDecision(change, signal);
      if (signal.aborted) return;
      setItems(undefined);
      const detail =
        result.status === "INVITED"
          ? " · 신청 기한 " + formatSeoulDateTime(result.expiresAt)
          : result.officeId
            ? " · 사무소 ID " + result.officeId
            : "";
      setNotice(
        `[내부 시험] ${result.officeName} · 신청 ${result.id} · ${states[result.status]}${detail}`,
      );
    } catch (error) {
      setItems(undefined);
      if (error instanceof ApiError && error.isStepUpRequired) {
        setStepUp(true);
        return;
      }
      const code = error instanceof ApiError ? error.status : 0;
      if (code === 401 || code === 403)
        setProblem("현재 운영자와 심사 권한을 확인한 뒤 다시 로그인하세요.");
      else if (code === 404 && !sent)
        setProblem(
          "이 서버에서는 내부 시험 신청을 조회할 수 없습니다. 일반 사무소 등록으로 진행하지 마세요.",
        );
      else if ([400, 404, 409, 422].includes(code))
        setProblem(
          "처리할 수 없습니다. 대상 회원의 가입·소속과 기존 초대 및 신청 상태를 확인하세요.",
        );
      else
        setProblem(
          sent
            ? "처리 결과를 확인하지 못했습니다. 다시 보내지 말고 심사 대기 목록, 신청자 화면과 운영 기록을 대조하세요."
            : "대기 목록을 확인하지 못했습니다. 운영자 계정을 확인하고 다시 조회하세요.",
        );
    } finally {
      running.current = null;
      setBusy(false);
      clear();
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-4 text-body [overflow-wrap:anywhere]">
      <Card
        title="내부 시험 사무소"
        tone="flat"
        description="사전 승인된 팀 계정만 처리합니다. 일반 중개사무소 인증, 고용 신고와 결제 개방은 포함되지 않습니다."
      >
        <div className="flex flex-col gap-3">
          <Button
            type="button"
            className="self-start"
            disabled={busy || !!decision}
            onClick={() => void run()}
          >
            내부 시험 신청 조회
          </Button>
          {busy && <p role="status">상태를 확인하고 있습니다.</p>}
          {notice && <p role="status">{notice}</p>}
          {problem && (
            <p role="alert" className="text-danger">
              {problem}
            </p>
          )}
        </div>
      </Card>
      {stepUp && (
        <OpsStepUpDialog
          expectedOperatorId={operatorId}
          onCancel={() => {
            setStepUp(false);
            setNotice("인증을 취소했습니다.");
          }}
          onSuccess={() => {
            setStepUp(false);
            setNotice("재인증했습니다. 목록을 다시 조회하고 직접 검토해 주세요.");
          }}
        />
      )}
      {items && decision && target ? (
        <Card title={action[decision.kind] + " 확인"} tone="flat">
          <div className="flex flex-col gap-3">
            <p>
              [내부 시험] {target.officeName} · 대표 회원 ID {target.applicantUserId} ·{" "}
              {target.staffUserId ? `직원 회원 ID ${target.staffUserId}` : "대표 단독"}
            </p>
            {decision.kind !== "invite" && <p>신청 번호 {decision.item.application.id}</p>}
            <p>
              {decision.kind === "invite"
                ? "대표가 본인 화면에서 고지를 확인하고 신청해야 합니다."
                : decision.kind === "approve"
                  ? target.staffUserId
                    ? "시험 사무소와 대표 소속을 만들며, 지정 직원의 참여는 대표가 별도로 승인합니다."
                    : "대표 한 명의 시험 사무소를 만듭니다. 직원 초대나 참여 요청은 생성되지 않습니다."
                  : "이 신청을 반려합니다. 같은 초대로 다시 신청할 수 없습니다."}
            </p>
            <label className="flex gap-2">
              <input
                type="checkbox"
                disabled={busy}
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              대상 회원과 내부 시험 승인 근거를 대조했습니다.
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={busy} onClick={clear}>
                취소
              </Button>
              <Button
                type="button"
                disabled={busy || !confirmed}
                onClick={() => void run(decision)}
              >
                {action[decision.kind]} 확정
              </Button>
            </div>
          </div>
        </Card>
      ) : (
        items && (
          <>
            <Card title="심사 대기" tone="flat">
              {items.length === 0 && <p>심사를 기다리는 내부 신청이 없습니다.</p>}
              {items.map((item) => (
                <div
                  key={item.application.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <p>
                    [내부 시험] {item.application.officeName} · 신청 {item.application.id} · 대표
                    회원 ID {item.applicantUserId} ·{" "}
                    {item.staffUserId ? `직원 회원 ID ${item.staffUserId}` : "대표 단독"}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(["approve", "reject"] as const).map((kind) => (
                      <Button
                        key={kind}
                        type="button"
                        aria-label={`신청 ${item.application.id} ${action[kind]} 검토`}
                        disabled={busy}
                        onClick={() => setDecision({ kind, item })}
                      >
                        {action[kind]} 검토
                      </Button>
                    ))}
                  </div>
                </div>
              ))}
              {items.length >= 100 && (
                <p>오래된 신청부터 100건까지 표시합니다. 처리 후 다시 조회하세요.</p>
              )}
            </Card>
            <Card
              title="사전 초대"
              tone="flat"
              description="대표 한 명만 신청할 때는 직원 ID를 비워 두세요. 전화번호나 사업자등록번호를 입력하지 마세요."
            >
              <div className="flex flex-col gap-3">
                <div className="grid gap-3 md:grid-cols-2">
                  <TextField
                    label="대표 회원 ID"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={16}
                    disabled={busy}
                    value={owner}
                    onValueChange={setOwner}
                  />
                  <TextField
                    label="지정 직원 회원 ID (선택)"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={16}
                    disabled={busy}
                    value={staff}
                    onValueChange={setStaff}
                    error={staff && owner === staff ? "서로 다른 두 계정을 지정하세요." : undefined}
                  />
                </div>
                <TextField
                  label="내부 시험 사무소명"
                  autoComplete="off"
                  maxLength={100}
                  disabled={busy}
                  value={officeName}
                  onValueChange={setOfficeName}
                  hint="사전에 확인한 명칭을 입력하세요. 실제 중개사무소 등록에 사용되지 않습니다."
                />
                <Button
                  className="self-start"
                  type="button"
                  disabled={!invitation.success || busy}
                  onClick={() => {
                    if (invitation.success)
                      setDecision({ kind: "invite", target: invitation.data });
                  }}
                >
                  사전 초대 검토
                </Button>
              </div>
            </Card>
          </>
        )
      )}
    </div>
  );
}
