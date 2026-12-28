"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "@/shared/api/api-error";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { TextField } from "@/shared/components/ui/text-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { OpsScreen } from "../components/common/ops-screen";
import { useClassifyInternalTestOffice, useInternalTestOffices } from "./billing-api";
import { describeBillingError, toOptionalNumber } from "./billing-model";

type Classification = { officeId: number; reason: string };

function InternalTestOfficesPanel() {
  const list = useInternalTestOffices();
  const classify = useClassifyInternalTestOffice();
  const submitting = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const confirmationNotice = useRef<HTMLParagraphElement>(null);
  const confirmationWasOpen = useRef(false);
  const [officeId, setOfficeId] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ officeId?: string; reason?: string }>({});
  const [confirmation, setConfirmation] = useState<Classification | null>(null);
  const [failed, setFailed] = useState("");
  const [savedOfficeId, setSavedOfficeId] = useState<number | null>(null);
  const [unconfirmedOfficeIds, setUnconfirmedOfficeIds] = useState<number[]>([]);

  useEffect(() => {
    if (confirmation) {
      confirmationNotice.current?.focus();
    } else if (confirmationWasOpen.current) {
      form.current?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
    }
    confirmationWasOpen.current = confirmation !== null;
  }, [confirmation]);

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!list.isSuccess || confirmation || submitting.current) return;

    const id = toOptionalNumber(officeId);
    const trimmed = reason.trim();
    const found: typeof errors = {};
    if (id === null || !Number.isSafeInteger(id) || id <= 0) {
      found.officeId = "유효한 사무소 ID를 입력해 주세요.";
    } else if (list.data.some((row) => row.officeId === id && row.internalTest)) {
      found.officeId = "이미 내부 시험 사무소로 분류됐습니다.";
    } else if (unconfirmedOfficeIds.includes(id)) {
      found.officeId = "이 사무소의 직전 요청 결과를 먼저 확인해 주세요.";
    }
    if (trimmed.length === 0 || trimmed.length > 500) {
      found.reason = "분류 사유를 1~500자로 입력해 주세요.";
    }
    setErrors(found);
    setFailed("");
    setSavedOfficeId(null);
    if (id !== null && !found.officeId && !found.reason) {
      setConfirmation({ officeId: id, reason: trimmed });
    }
  }

  async function submit() {
    if (!confirmation || !list.isSuccess || submitting.current) return;
    submitting.current = true;
    const id = confirmation.officeId;
    try {
      await classify.mutateAsync(confirmation);
      setSavedOfficeId(id);
      setOfficeId("");
      setReason("");
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        setFailed("분류 권한이 없거나 서버에서 허용한 시험 사무소가 아닙니다.");
      } else if (error instanceof ApiError && error.status === 409) {
        setFailed("이미 처리된 분류입니다. 최신 분류 목록을 확인해 주세요.");
        void list.refetch();
      } else if (error instanceof ApiError && error.status < 500) {
        setFailed(describeBillingError(error, "분류 요청을 완료하지 못했습니다."));
      } else {
        setFailed(
          "분류 결과를 확인하지 못했습니다. 목록을 새로 확인하고 다시 요청하기 전에 결제 담당자와 처리 여부를 확인해 주세요.",
        );
        setUnconfirmedOfficeIds((ids) => [...ids, id]);
        void list.refetch();
      }
    } finally {
      setConfirmation(null);
      submitting.current = false;
    }
  }

  return (
    <>
      <Card title="분류된 사무소">
        {list.isPending ? (
          <p role="status" className="text-body text-ink-2">
            목록을 불러오는 중입니다.
          </p>
        ) : list.isError ? (
          <div className="flex flex-col items-start gap-3">
            <p role="alert" className="text-body text-danger">
              {describeBillingError(list.error, "분류 목록을 불러오지 못했습니다.")}
            </p>
            <Button
              variant="outlined"
              isLoading={list.isFetching}
              onClick={() => void list.refetch()}
            >
              목록 다시 조회
            </Button>
          </div>
        ) : list.data.length === 0 ? (
          <p className="text-body text-ink-2">내부 시험으로 분류된 사무소가 없습니다.</p>
        ) : (
          <ul className="divide-y divide-line">
            {list.data.map((row) => (
              <li
                key={row.officeId}
                className="flex min-w-0 flex-col gap-1 py-3 first:pt-0 last:pb-0"
              >
                <p className="text-body font-semibold text-ink">
                  사무소 {row.officeId} · {row.internalTest ? "내부 시험" : "분류 해제"}
                </p>
                <time className="text-caption text-ink-2" dateTime={row.recordedAt}>
                  {formatSeoulDateTime(row.recordedAt)}
                </time>
                <p className="break-words whitespace-pre-wrap text-body text-ink-2">{row.reason}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {list.isSuccess ? (
        <Card
          title="내부 시험으로 분류"
          description="사전에 승인된 내부 시험 사무소만 지정하세요. 자동 과금과 안내 발송에서 제외됩니다. 수동 결제 허용은 별도이며 매출과 통계의 시험 자료는 따로 대조해 주세요."
        >
          <form ref={form} className="flex max-w-xl flex-col gap-4" onSubmit={prepare}>
            <TextField
              label="사무소 ID"
              inputMode="numeric"
              value={officeId}
              onValueChange={setOfficeId}
              error={errors.officeId}
              disabled={confirmation !== null}
            />
            <TextAreaField
              label="분류 사유"
              value={reason}
              onValueChange={setReason}
              error={errors.reason}
              hint="감사 기록에 남습니다. 고객 정보나 결제 정보를 적지 마세요."
              maxLength={500}
              rows={3}
              disabled={confirmation !== null}
            />
            {confirmation ? (
              <div className="flex flex-col items-start gap-3">
                <p ref={confirmationNotice} tabIndex={-1} className="text-body text-ink">
                  사무소 ID {confirmation.officeId}에 내부 시험 분류를 적용합니다. 최근 5분 이내
                  재인증이 필요합니다. 분류 이력은 감사 기록에 남습니다.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="cancel"
                    disabled={classify.isPending}
                    onClick={() => setConfirmation(null)}
                  >
                    취소
                  </Button>
                  <Button
                    type="button"
                    isLoading={classify.isPending}
                    onClick={() => void submit()}
                  >
                    분류 확정
                  </Button>
                </div>
              </div>
            ) : (
              <Button type="submit" className="self-start">
                분류 검토
              </Button>
            )}
            {failed ? (
              <p role="alert" className="text-body text-danger">
                {failed}
              </p>
            ) : null}
            {savedOfficeId !== null ? (
              <p role="status" className="text-body text-ink">
                사무소 ID {savedOfficeId}의 내부 시험 분류를 완료했습니다.
              </p>
            ) : null}
          </form>
        </Card>
      ) : null}
    </>
  );
}

export function InternalTestOfficesScreen() {
  return (
    <OpsScreen
      title="내부 시험 사무소"
      roles={["BILLING"]}
      actions={
        <Link
          href="/ops/billing"
          className="clickable-link text-body font-semibold text-primary underline"
        >
          청구서 목록
        </Link>
      }
    >
      <InternalTestOfficesPanel />
    </OpsScreen>
  );
}
