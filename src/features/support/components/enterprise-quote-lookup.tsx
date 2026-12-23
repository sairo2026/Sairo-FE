"use client";

import { useRef, useState, type FormEvent } from "react";
import type { EnterpriseLeadStatusResponse } from "@/lib/api/contracts/support.schema";
import { ApiError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { formatKrw, formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { acceptEnterpriseQuote, fetchEnterpriseLead } from "../api/support.api";

type Credentials = { leadId: number; trackingKey: string };
type Lead = EnterpriseLeadStatusResponse;

const STATUS_LABELS: Record<string, string> = {
  RECEIVED: "접수",
  ASSIGNED: "담당 배정",
  CONSULTING: "상담",
  QUOTED: "견적 발행",
  ACCEPTED: "견적 수락",
  REJECTED: "견적 거절",
  CONTRACTED: "계약",
  CLOSED: "종료",
};

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  BANK_TRANSFER: "계좌이체",
  CARD: "카드",
};

function lookupError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 404 || error.status === 403) {
      return "접수 정보를 확인하지 못했습니다. 접수 번호와 확인 코드를 확인해 주세요.";
    }
    if (error.status === 429) {
      return "조회 요청이 많습니다. 잠시 뒤 다시 확인해 주세요.";
    }
  }
  return "처리 상태를 확인하지 못했습니다. 잠시 뒤 다시 확인해 주세요.";
}

function EnterpriseQuotePanel() {
  const [leadNumber, setLeadNumber] = useState("");
  const [trackingKey, setTrackingKey] = useState("");
  const [credentials, setCredentials] = useState<Credentials>();
  const [lead, setLead] = useState<Lead>();
  const [serviceConfirmed, setServiceConfirmed] = useState(false);
  const [refundConfirmed, setRefundConfirmed] = useState(false);
  const [needsStatus, setNeedsStatus] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState<string>();

  function start() {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    return true;
  }

  function finish() {
    inFlight.current = false;
    setBusy(false);
  }

  function showLead(result: Lead) {
    setLead(result);
    setServiceConfirmed(false);
    setRefundConfirmed(false);
    setNeedsStatus(false);
  }

  async function read(input: Credentials) {
    const result = await fetchEnterpriseLead(input);
    if (result.leadId !== input.leadId) throw new Error("Unexpected inquiry result");
    return result;
  }

  async function lookup(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const input = credentials ?? { leadId: Number(leadNumber), trackingKey: trackingKey.trim() };
    if (!Number.isSafeInteger(input.leadId) || input.leadId <= 0 || !input.trackingKey) {
      setError("접수 번호와 접수 확인 코드를 입력해 주세요.");
      return;
    }
    if (!start()) return;
    try {
      showLead(await read(input));
      setCredentials(input);
      setTrackingKey("");
    } catch (caught) {
      setError(lookupError(caught));
    } finally {
      finish();
    }
  }

  const terms = lead?.quoteTerms;
  const serviceCheck = terms?.checkItems.find((item) => item.code === "SERVICE_SCOPE_CONFIRMED");
  const refundCheck = terms?.checkItems.find((item) => item.code === "REFUND_TERMS_ACKNOWLEDGED");
  const canAccept = Boolean(
    lead?.status === "QUOTED" &&
    lead.quoteAcceptanceOpen &&
    lead.quoteId &&
    lead.quoteVersion &&
    lead.quoteTermsHash &&
    terms?.checkItems.length === 2 &&
    serviceCheck &&
    refundCheck,
  );

  async function confirm() {
    if (
      !canAccept ||
      needsStatus ||
      !credentials ||
      !lead?.quoteId ||
      !lead.quoteVersion ||
      !lead.quoteTermsHash ||
      !serviceConfirmed ||
      !refundConfirmed ||
      !start()
    ) {
      return;
    }
    const { quoteId, quoteVersion, quoteTermsHash } = lead;
    try {
      const result = await acceptEnterpriseQuote({
        ...credentials,
        quoteId,
        decision: {
          acknowledgedQuoteVersion: quoteVersion,
          acknowledgedQuoteTermsHash: quoteTermsHash,
          confirmed: serviceConfirmed,
          refundTermsAcknowledged: refundConfirmed,
        },
      });
      if (
        result.status !== "ACCEPTED" ||
        result.leadId !== credentials.leadId ||
        result.quoteId !== quoteId ||
        result.quoteVersion !== quoteVersion
      ) {
        throw new Error("Unexpected quote decision");
      }
      showLead({ ...lead, status: result.status, version: result.version });
    } catch (caught) {
      if (caught instanceof ApiError && caught.status < 500 && caught.status !== 409) {
        setError(
          caught.status === 429
            ? "요청이 많습니다. 잠시 뒤 견적 상태를 확인해 주세요."
            : "견적 수락을 기록하지 못했습니다. 견적 상태를 다시 확인해 주세요.",
        );
        setNeedsStatus(true);
      } else {
        try {
          const current = await read(credentials);
          showLead(current);
          if (current.status === "QUOTED") {
            setError("최신 견적을 확인하고 두 항목에 다시 동의해 주세요.");
          }
        } catch {
          setNeedsStatus(true);
          setError("수락 결과를 확인하지 못했습니다. 처리 상태를 다시 조회해 주세요.");
        }
      }
    } finally {
      finish();
    }
  }

  return (
    <div className="mt-4 flex flex-col gap-4">
      {!lead ? (
        <form onSubmit={(event) => void lookup(event)} className="flex flex-col items-start gap-4">
          <TextField
            label="접수 번호"
            inputMode="numeric"
            value={leadNumber}
            onValueChange={setLeadNumber}
            autoComplete="off"
            disabled={busy}
            maxLength={16}
            required
          />
          <TextField
            label="접수 확인 코드"
            value={trackingKey}
            onValueChange={setTrackingKey}
            autoComplete="off"
            disabled={busy}
            maxLength={200}
            required
          />
          <Button type="submit" isLoading={busy}>
            처리 상태 조회
          </Button>
        </form>
      ) : (
        <>
          <DetailList
            layout="stacked"
            items={[
              {
                label: "처리 상태",
                value: Object.hasOwn(STATUS_LABELS, lead.status)
                  ? STATUS_LABELS[lead.status]
                  : "상태 확인 필요",
              },
              { label: "견적 버전", value: lead.quoteVersion },
              {
                label: "견적 금액",
                value: typeof lead.quoteAmount === "number" ? formatKrw(lead.quoteAmount) : null,
              },
              {
                label: "견적 유효 시각",
                value: lead.quoteExpiresAt ? formatSeoulDateTime(lead.quoteExpiresAt) : null,
              },
              ...(terms
                ? [
                    { label: "사무소 수", value: terms.officeCount },
                    { label: "사용자 수", value: terms.seatCount },
                    { label: "세액", value: formatKrw(terms.taxAmount) },
                    {
                      label: "제공 예정일",
                      value: formatSeoulDate(terms.deliveryDueAt),
                    },
                    {
                      label: "결제 방법",
                      value: Object.hasOwn(PAYMENT_METHOD_LABELS, terms.paymentMethod)
                        ? PAYMENT_METHOD_LABELS[terms.paymentMethod]
                        : terms.paymentMethod,
                    },
                  ]
                : []),
            ]}
          />
          {terms ? (
            <dl className="flex flex-col gap-3 text-body text-ink">
              <div>
                <dt className="font-semibold">서비스 범위</dt>
                <dd className="whitespace-pre-wrap break-words">{terms.serviceScope}</dd>
              </div>
              <div>
                <dt className="font-semibold">환불 조건</dt>
                <dd className="whitespace-pre-wrap break-words">{terms.refundTerms}</dd>
              </div>
            </dl>
          ) : null}
          {lead.quoteTermsHash ? (
            <details className="break-all text-caption text-ink-2">
              <summary>견적 원문 확인 정보</summary>
              {terms ? <p>견적 수락 문구 버전 {terms.copyVersion}</p> : null}
              <p>견적 원문 해시 {lead.quoteTermsHash}</p>
            </details>
          ) : null}
          {lead.status === "ACCEPTED" ? <FormNotice>견적 수락이 기록되었습니다.</FormNotice> : null}
          {lead.status === "QUOTED" && !canAccept ? (
            <FormNotice>현재 온라인 견적 수락을 이용할 수 없습니다.</FormNotice>
          ) : null}
          {canAccept && serviceCheck && refundCheck ? (
            <>
              <Checkbox
                label={serviceCheck.text}
                checked={serviceConfirmed}
                disabled={busy || needsStatus}
                onCheckedChange={setServiceConfirmed}
              />
              <Checkbox
                label={refundCheck.text}
                checked={refundConfirmed}
                disabled={busy || needsStatus}
                onCheckedChange={setRefundConfirmed}
              />
              <div>
                <Button
                  disabled={!serviceConfirmed || !refundConfirmed || busy || needsStatus}
                  onClick={() => void confirm()}
                >
                  견적 수락 기록
                </Button>
              </div>
            </>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="outlined" disabled={busy} onClick={() => void lookup()}>
              처리 상태 다시 조회
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setCredentials(undefined);
                setLead(undefined);
                setLeadNumber("");
                setError(undefined);
              }}
            >
              다른 문의 조회
            </Button>
          </div>
        </>
      )}
      {error ? <FormAlert>{error}</FormAlert> : null}
    </div>
  );
}

export function EnterpriseQuoteLookup() {
  const [open, setOpen] = useState(false);

  return (
    <details
      className="rounded-card border border-line bg-white px-5 py-4"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-semibold text-primary">접수한 도입 문의 확인</summary>
      {open ? <EnterpriseQuotePanel /> : null}
    </details>
  );
}
