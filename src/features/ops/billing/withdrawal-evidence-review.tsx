"use client";

import { useEffect, useRef, useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { describeBillingError } from "./billing-model";
import type { WithdrawalCase } from "./legal-withdrawal-api";
import { readWithdrawalOriginal, useConfirmWithdrawalOriginals } from "./withdrawal-originals-api";
import type { WithdrawalOriginalContent } from "./withdrawal-originals-api";

export function WithdrawalEvidenceReview({
  refundId,
  evidence,
  onConfirmed,
}: {
  refundId: number;
  evidence: NonNullable<WithdrawalCase["evidence"]>;
  onConfirmed: (id: number) => void;
}) {
  const confirm = useConfirmWithdrawalOriginals(refundId);
  const controller = useRef<AbortController | null>(null);
  const [content, setContent] = useState<WithdrawalOriginalContent>();
  const [pendingId, setPendingId] = useState<string>();
  const [readDigests, setReadDigests] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const references = [
    { id: evidence.determination.receiptEvidenceId, label: "접수 근거" },
    { id: evidence.determination.decisionEvidenceId, label: "서비스·금액 판정 근거" },
    ...(evidence.determination.calendarEvidenceId
      ? [{ id: evidence.determination.calendarEvidenceId, label: "영업일 산정 근거" }]
      : []),
  ];
  const digests = references
    .map(({ id }) => readDigests[id])
    .filter((digest): digest is string => digest !== undefined);
  const allRead = digests.length === references.length;
  useEffect(() => () => controller.current?.abort(), []);

  async function openOriginal(id: string) {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setError(undefined);
    setContent(undefined);
    setPendingId(id);
    try {
      const original = await readWithdrawalOriginal(refundId, id, current.signal);
      if (current.signal.aborted) return;
      if (original.original.id !== id) {
        setError("요청한 근거와 서버 응답이 일치하지 않습니다.");
        return;
      }
      setContent(original);
    } catch (caught) {
      if (!current.signal.aborted) {
        setError(describeBillingError(caught, "이 사건의 근거 원본을 열지 못했습니다."));
      }
    } finally {
      if (controller.current === current && !current.signal.aborted) setPendingId(undefined);
    }
  }

  async function submit() {
    if (!allRead || confirm.isPending) return;
    setError(undefined);
    try {
      await confirm.mutateAsync({ determinationId: evidence.id, digests });
      onConfirmed(evidence.id);
    } catch (caught) {
      setError(
        describeBillingError(
          caught,
          "확인한 근거의 검토를 기록하지 못했습니다. 최신 판정을 확인해 주세요.",
        ),
      );
    }
  }

  return (
    <div className="mt-4 flex flex-col gap-3">
      <p className="text-caption text-ink-2">
        최근 5분 이내에 재인증하고 현재 판정에 연결된 근거를 각각 확인해 주세요.
      </p>
      <div className="flex flex-wrap gap-3">
        {references.map(({ id, label }) => (
          <Button
            key={id}
            variant="outlined"
            disabled={pendingId !== undefined || confirm.isPending}
            isLoading={id === pendingId}
            onClick={() => void openOriginal(id)}
          >
            {label} 보기
          </Button>
        ))}
        <Button
          disabled={!allRead || content !== undefined}
          isLoading={confirm.isPending}
          onClick={() => void submit()}
        >
          근거 검토 확인
        </Button>
      </div>
      {error ? <FormAlert>{error}</FormAlert> : null}
      {content ? (
        <Modal
          isOpen
          title="이 사건의 근거 원본"
          onClose={() => setContent(undefined)}
          footer={
            <>
              <Button variant="cancel" onClick={() => setContent(undefined)}>
                닫기
              </Button>
              <Button
                variant="submit"
                onClick={() => {
                  setReadDigests((current) => ({
                    ...current,
                    [content.original.id]: content.original.digest,
                  }));
                  setContent(undefined);
                }}
              >
                내용 확인
              </Button>
            </>
          }
        >
          <p className="mb-3 text-caption text-ink-2">
            근거 발생 시각 {formatSeoulDateTime(content.original.occurredAt)}
          </p>
          <p className="whitespace-pre-wrap break-words text-body text-ink">
            {content.sourceExtract}
          </p>
        </Modal>
      ) : null}
    </div>
  );
}
