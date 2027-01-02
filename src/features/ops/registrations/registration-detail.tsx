"use client";

import { useEffect, useRef, useState } from "react";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { Checkbox } from "@/shared/components/ui/select-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { OpsDetailList } from "../components/common/ops-detail-list";
import { OpsReasonDialog } from "../components/common/ops-reason-dialog";
import { OpsScreen } from "../components/common/ops-screen";
import { OpsStatusBadge } from "../components/common/ops-status-badge";
import { describeOpsError } from "../model/ops-errors";
import { useOpsSession } from "../model/ops-session";
import { ApiError } from "@/shared/api/client";
import { useOfficeRevoke, useRegistrationActions, useRegistrationDetail } from "./registration-api";
import {
  CHECKLIST_ITEMS,
  DOWNLOADABLE_STATUSES,
  EVIDENCE_LABELS,
  REGISTRATION_STATUS,
  toSeoulIso,
} from "./registration-model";
import type { RegistrationDetail } from "./registration-model";

type Notice = { tone: "ok" | "error"; text: string };

function describeRegistrationError(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.code === "EVIDENCE_NOT_FOUND") {
    return "해당 증빙 서류를 찾을 수 없습니다. 현재 제출 버전에 없는 서류일 수 있습니다.";
  }
  return describeOpsError(error, fallback);
}

function NoticeLine({ notice }: { notice: Notice | null }) {
  if (!notice) return null;
  return (
    <p
      role={notice.tone === "error" ? "alert" : "status"}
      className={notice.tone === "error" ? "text-caption text-danger" : "text-caption text-ink"}
    >
      {notice.text}
    </p>
  );
}

/** 받은 서류 주소. 이 화면의 상태에만 두고, 만료되거나 신청·운영자·제출 버전이 바뀌면 버린다. */
type EvidenceLink = { type: string; url: string; expiresAt: string; revisionNo: number };

function isExpired(expiresAt: string): boolean {
  return Date.parse(expiresAt) <= new Date().getTime();
}

/** 새 창이 막혔을 때 이어서 누르는 링크. noopener로 열면 막혔는지 알 수 없어 받은 뒤에는 항상 보인다. */
function EvidenceOpenLink({ link, onExpire }: { link: EvidenceLink; onExpire: () => void }) {
  const { expiresAt } = link;
  const expire = useRef(onExpire);
  useEffect(() => {
    expire.current = onExpire;
  });
  useEffect(() => {
    const remaining = Math.max(0, Date.parse(expiresAt) - new Date().getTime());
    const timer = window.setTimeout(() => expire.current(), remaining);
    return () => window.clearTimeout(timer);
  }, [expiresAt]);
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${EVIDENCE_LABELS[link.type] ?? link.type} 서류 받기 (새 창)`}
      className="inline-flex min-h-8 items-center text-caption font-semibold text-primary underline clickable-link"
      onClick={(event) => {
        // 기기가 잠들어 타이머가 늦었을 때도 만료된 주소는 열지 않는다.
        if (!isExpired(expiresAt)) return;
        event.preventDefault();
        onExpire();
      }}
    >
      서류 받기
    </a>
  );
}

/** 지금 제출 버전에서 받을 수 있는 서류 종류. 받을 수 없는 상태면 비어 있다. */
function downloadableTypes(detail: RegistrationDetail): readonly string[] {
  if (!detail.hasEvidence || !DOWNLOADABLE_STATUSES.includes(detail.status)) return [];
  const current = detail.revisions.find((rev) => rev.revisionNo === detail.currentRevisionNo);
  return current?.evidenceTypes ?? [];
}

function EvidenceCard({
  detail,
  onDownload,
  pendingType,
  link,
  onLinkExpire,
}: {
  detail: RegistrationDetail;
  onDownload: (type: string) => void;
  pendingType: string | null;
  link: EvidenceLink | null;
  onLinkExpire: () => void;
}) {
  const current = detail.revisions.find((rev) => rev.revisionNo === detail.currentRevisionNo);
  const types = current?.evidenceTypes ?? [];
  const canDownload = detail.hasEvidence && DOWNLOADABLE_STATUSES.includes(detail.status);
  const openLink =
    link?.revisionNo === detail.currentRevisionNo && downloadableTypes(detail).includes(link.type)
      ? link
      : null;
  return (
    <Card title="증빙 서류 대조">
      <p className="mb-3 text-caption text-ink-2">
        서류는 신청 상태가 심사 대기나 보완 요청일 때만 받을 수 있습니다. 받은 서류는 새 창으로
        열리고, 여는 주소는 짧은 시간만 유효하며 따로 저장하지 않습니다.
      </p>
      <p role="status" className="text-caption text-ink">
        {openLink
          ? "새 창이 열리지 않았거나 파일을 받지 못했으면 '서류 받기'를 눌러 주세요."
          : null}
      </p>
      {!canDownload ? (
        <p role="note" className="mb-3 text-caption text-danger">
          {detail.hasEvidence
            ? "현재 신청 상태에서는 증빙 서류를 받을 수 없습니다."
            : "제출된 증빙 서류가 없습니다."}
        </p>
      ) : null}
      {types.length === 0 ? (
        <p className="text-body text-ink-2">현재 제출 버전에 증빙 서류가 없습니다.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {types.map((type) => (
            <li key={type} className="flex items-center justify-between gap-4">
              <span className="text-body text-ink">{EVIDENCE_LABELS[type] ?? type}</span>
              <span className="flex shrink-0 items-center gap-3">
                {openLink?.type === type ? (
                  <EvidenceOpenLink link={openLink} onExpire={onLinkExpire} />
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!canDownload || (pendingType !== null && pendingType !== type)}
                  isLoading={pendingType === type}
                  aria-label={`${EVIDENCE_LABELS[type] ?? type} 받기`}
                  onClick={() => onDownload(type)}
                >
                  받기
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ChecklistCard({
  detail,
  onToggle,
  pendingCode,
}: {
  detail: RegistrationDetail;
  onToggle: (code: string, checked: boolean) => void;
  pendingCode: string | null;
}) {
  const isEditable = detail.status === "PENDING_REVIEW";
  return (
    <Card title="필수 확인 항목">
      <p className="mb-3 text-caption text-ink-2">
        제출 버전 {detail.currentRevisionNo} 기준입니다. 다섯 항목을 모두 확인해야 승인할 수
        있습니다. 확인 출처 조회 결과와 고용명부 원본 대조 결과는 저장하지 않고, 확인했음만
        기록합니다.
      </p>
      <ul className="flex flex-col gap-4">
        {CHECKLIST_ITEMS.map((item) => {
          const entry = detail.reviewChecklist.find((row) => row.itemCode === item.code);
          const checked = entry?.checked ?? false;
          return (
            <li key={item.code} className="flex flex-col gap-1">
              <Checkbox
                label={item.label}
                checked={checked}
                disabled={!isEditable || pendingCode !== null}
                onCheckedChange={(next) => onToggle(item.code, next)}
              />
              <span className="pl-9 text-caption text-ink-2">{item.hint}</span>
              {checked && entry?.checkedByOperatorName ? (
                <span className="pl-9 text-caption text-ink-2">
                  {entry.checkedByOperatorName} 확인
                  {entry.checkedAt ? ` · ${formatSeoulDateTime(entry.checkedAt)}` : ""}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {!isEditable ? (
        <p className="mt-3 text-caption text-ink-2">
          심사 대기 상태에서만 확인 상태를 바꿀 수 있습니다.
        </p>
      ) : null}
    </Card>
  );
}

function SupplementForm({
  onSubmit,
  onClose,
}: {
  onSubmit: (reason: string, dueAt: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [openedAt] = useState(() => Date.now());
  const [date, setDate] = useState("");
  const [time, setTime] = useState("18:00");
  const dueAt = toSeoulIso(date, time);
  const isFuture = dueAt !== null && Date.parse(dueAt) > openedAt;
  const error = date !== "" && !isFuture ? "보완 기한은 지금 이후여야 합니다." : undefined;
  return (
    <OpsReasonDialog
      isOpen
      title="보완 요청"
      description="사무소 등록 신청자가 보완 사유와 기한을 확인할 수 있습니다."
      reasonLabel="보완 사유(등록 신청자에게 표시)"
      confirmLabel="보완 요청"
      isReady={isFuture}
      onSubmit={(reason) => onSubmit(reason, dueAt ?? "")}
      onClose={onClose}
    >
      <div className="flex gap-4">
        <DateTimeField label="보완 기한 날짜" kind="date" value={date} onValueChange={setDate} />
        <DateTimeField
          label="보완 기한 시각"
          kind="time"
          value={time}
          onValueChange={setTime}
          error={error}
        />
      </div>
    </OpsReasonDialog>
  );
}

function SupplementDialog({
  isOpen,
  onSubmit,
  onClose,
}: {
  isOpen: boolean;
  onSubmit: (reason: string, dueAt: string) => Promise<unknown>;
  onClose: () => void;
}) {
  if (!isOpen) return null;
  return <SupplementForm onSubmit={onSubmit} onClose={onClose} />;
}

export function RevokeDialog({
  isOpen,
  onSubmit,
  onClose,
}: {
  isOpen: boolean;
  onSubmit: (reason: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  return (
    <OpsReasonDialog
      isOpen={isOpen}
      title="사무소 인증 회수"
      description="이 화면에서는 회수를 되돌릴 수 없습니다. 이 사무소의 인증이 취소되고 처리 기록은 감사 로그에 남습니다."
      reasonLabel="회수 사유"
      confirmLabel="인증 회수"
      isReady={confirmed}
      onSubmit={onSubmit}
      onClose={() => {
        setConfirmed(false);
        onClose();
      }}
    >
      <Checkbox
        label="되돌릴 수 없음을 확인했습니다"
        checked={confirmed}
        onCheckedChange={setConfirmed}
      />
    </OpsReasonDialog>
  );
}

type DialogKind = "approve" | "supplement" | "reject" | "revoke" | null;

function RegistrationBody({ detail }: { detail: RegistrationDetail }) {
  const id = detail.registrationId;
  const actions = useRegistrationActions(id);
  const revoke = useOfficeRevoke();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pendingType, setPendingType] = useState<string | null>(null);
  const [pendingCode, setPendingCode] = useState<string | null>(null);
  const [evidenceLink, setEvidenceLink] = useState<EvidenceLink | null>(null);
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);

  const isPending = detail.status === "PENDING_REVIEW";
  const canReject = isPending || detail.status === "SUPPLEMENT_REQUESTED";
  const canRevoke = detail.status === "APPROVED" && typeof detail.officeId === "number";

  async function download(type: string) {
    const revisionNo = detail.currentRevisionNo;
    setPendingType(type);
    setNotice(null);
    setEvidenceLink(null);
    try {
      const { downloadUrl, expiresAt } = await actions.requestEvidenceUrl(type);
      // 재인증을 기다리는 사이 다른 신청이나 다른 운영자로 바뀌었으면 받은 주소를 쓰지 않는다.
      if (!isShown.current) return;
      // 그사이 다시 제출했거나 심사 상태가 바뀌었으면 화면에서 보던 것과 다른 서류일 수 있어 열지 않는다.
      const latest = await actions.readLatest();
      if (!isShown.current) return;
      if (latest.currentRevisionNo !== revisionNo || !downloadableTypes(latest).includes(type)) {
        setNotice({
          tone: "error",
          text: "신청 내용이 그사이 바뀌어 서류를 열지 않았습니다. 바뀐 내용을 확인한 뒤 다시 받아 주세요.",
        });
        void actions.refresh();
        return;
      }
      setEvidenceLink({ type, url: downloadUrl, expiresAt, revisionNo });
      window.open(downloadUrl, "_blank", "noopener,noreferrer");
    } catch (error) {
      setNotice({
        tone: "error",
        text: describeRegistrationError(error, "서류를 받지 못했습니다."),
      });
    } finally {
      setPendingType(null);
    }
  }

  async function toggle(code: string, checked: boolean) {
    setPendingCode(code);
    setNotice(null);
    try {
      await actions.saveChecklist.mutateAsync([{ itemCode: code, checked }]);
    } catch (error) {
      setNotice({
        tone: "error",
        text: describeOpsError(error, "확인 상태를 저장하지 못했습니다."),
      });
    } finally {
      setPendingCode(null);
    }
  }

  async function approve() {
    try {
      await actions.approve.mutateAsync();
      setNotice({ tone: "ok", text: "인증 신청을 승인했습니다." });
    } catch (error) {
      setNotice({ tone: "error", text: describeOpsError(error, "승인하지 못했습니다.") });
    }
    setDialog(null);
  }

  return (
    <div className="flex flex-col gap-6">
      <Card title="신청 정보">
        <OpsDetailList
          items={[
            {
              label: "상태",
              value: <OpsStatusBadge status={detail.status} map={REGISTRATION_STATUS} />,
            },
            { label: "사무소명", value: detail.requestedOfficeName },
            {
              label: "심사 기한",
              value: detail.reviewDueAt ? formatSeoulDateTime(detail.reviewDueAt) : null,
            },
            { label: "대표자", value: detail.requestedRepresentativeName },
            { label: "대표 연락처", value: detail.requestedRepresentativePhone },
            { label: "주소", value: detail.requestedAddress },
            { label: "사업자등록번호", value: detail.businessRegistrationNumber },
            { label: "개설등록번호", value: detail.realEstateLicenseNumber },
            { label: "개설등록관청", value: detail.registrationAuthority },
            { label: "사업자 구분", value: detail.entityType === "CORPORATION" ? "법인" : "개인" },
            {
              label: "신청자 등록관계",
              value:
                detail.applicantRegistrationRelation === "REPRESENTATIVE"
                  ? "대표 본인"
                  : detail.applicantRegistrationRelation,
            },
            { label: "심사 대상 제출 버전", value: `${detail.currentRevisionNo}` },
            { label: "반려 사유", value: detail.rejectionReason },
          ]}
        />
      </Card>
      <EvidenceCard
        detail={detail}
        onDownload={(type) => void download(type)}
        pendingType={pendingType}
        link={evidenceLink}
        onLinkExpire={() => setEvidenceLink(null)}
      />
      <ChecklistCard
        detail={detail}
        onToggle={(code, next) => void toggle(code, next)}
        pendingCode={pendingCode}
      />
      <Card title="처리">
        <div className="flex flex-col gap-3">
          <NoticeLine notice={notice} />
          {isPending && !detail.canApprove ? (
            <p className="text-caption text-ink-2">
              필수 확인 항목을 모두 확인하면 승인할 수 있습니다.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Button
              disabled={!isPending || !detail.canApprove}
              onClick={() => setDialog("approve")}
            >
              승인
            </Button>
            <Button
              variant="outlined"
              disabled={!isPending}
              onClick={() => setDialog("supplement")}
            >
              보완 요청
            </Button>
            <Button variant="ghost" disabled={!canReject} onClick={() => setDialog("reject")}>
              반려
            </Button>
            {canRevoke ? (
              <Button variant="ghost" onClick={() => setDialog("revoke")}>
                사무소 인증 회수
              </Button>
            ) : null}
          </div>
          {detail.status === "APPROVED" && !canRevoke ? (
            <p className="text-caption text-ink-2">인증 회수는 고객사 상세에서 합니다.</p>
          ) : null}
        </div>
      </Card>
      <Card title="상태 이력">
        {detail.statusHistory.length === 0 ? (
          <p className="text-body text-ink-2">상태 이력이 없습니다.</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {detail.statusHistory.map((row) => (
              <li key={row.historyId} className="text-body text-ink">
                {formatSeoulDateTime(row.createdAt)} ·{" "}
                {row.fromStatus
                  ? `${REGISTRATION_STATUS[row.fromStatus]?.label ?? row.fromStatus} → `
                  : ""}
                {REGISTRATION_STATUS[row.toStatus]?.label ?? row.toStatus}
                {row.reason ? ` · ${row.reason}` : ""}
              </li>
            ))}
          </ol>
        )}
      </Card>
      <ConfirmDialog
        isOpen={dialog === "approve"}
        title="인증 신청 승인"
        message="승인하면 사무소와 대표 소속이 만들어지고 승인 기록이 감사 로그에 남습니다."
        confirmLabel="승인"
        isPending={actions.approve.isPending}
        onConfirm={() => void approve()}
        onCancel={() => setDialog(null)}
      />
      <SupplementDialog
        isOpen={dialog === "supplement"}
        onSubmit={async (reason, dueAt) => {
          await actions.requestSupplement.mutateAsync({ reason, supplementDueAt: dueAt });
          setNotice({ tone: "ok", text: "보완을 요청했습니다." });
        }}
        onClose={() => setDialog(null)}
      />
      <OpsReasonDialog
        isOpen={dialog === "reject"}
        title="인증 신청 반려"
        description="반려 사유는 사무소 등록 신청자가 확인할 수 있습니다."
        reasonLabel="반려 사유(등록 신청자에게 표시)"
        confirmLabel="반려"
        onSubmit={async (reason) => {
          await actions.reject.mutateAsync(reason);
          setNotice({ tone: "ok", text: "인증 신청을 반려했습니다." });
        }}
        onClose={() => setDialog(null)}
      />
      <RevokeDialog
        isOpen={dialog === "revoke"}
        onSubmit={async (reason) => {
          if (typeof detail.officeId !== "number") return;
          await revoke.mutateAsync({ officeId: detail.officeId, reason });
          setNotice({ tone: "ok", text: "사무소 인증을 회수했습니다." });
        }}
        onClose={() => setDialog(null)}
      />
    </div>
  );
}

function RegistrationDetailLoader({ registrationId }: { registrationId: number }) {
  const query = useRegistrationDetail(registrationId);
  const { operatorId } = useOpsSession();
  return (
    <QueryGate query={query} loadingLabel="인증 신청을 불러오는 중입니다">
      {(detail) => (
        // 신청이나 운영자가 바뀌면 받은 서류 주소를 포함한 화면 상태를 모두 새로 시작한다.
        <RegistrationBody key={`${operatorId}:${detail.registrationId}`} detail={detail} />
      )}
    </QueryGate>
  );
}

export function RegistrationDetailScreen({ registrationId }: { registrationId: number }) {
  return (
    <OpsScreen title={`인증 신청 ${registrationId}`} roles={["REVIEW"]}>
      <RegistrationDetailLoader registrationId={registrationId} />
    </OpsScreen>
  );
}
