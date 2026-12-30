"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { dealTypeLabel } from "@/features/property/model/format";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList } from "@/shared/components/feedback/page-parts";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog, Modal } from "@/shared/components/ui/modal";
import { formatKrw, formatSeoulDateTime } from "@/shared/lib/format";
import { answerOffer, fetchSharedProperty, listReceivedOffers } from "../api/cobrokerage.api";
import type { OfferAnswer, ReceivedOffer, SharedProperty } from "../api/cobrokerage.api";
import { visitKeys } from "../hooks/visit-queries";
import {
  OFFER_LIMIT_COPY,
  OFFER_STATE,
  describeOfferError,
  shareItemsText,
} from "../model/cobrokerage";
import { labelOf } from "../model/labels";
import { GRANT_SCOPE_LABEL } from "../model/request-labels";
import { OfferPager } from "./offer-pager";

const ANSWER_COPY: Record<
  OfferAnswer,
  { title: string; confirm: string; done: string; message: (office: string) => string }
> = {
  accept: {
    title: "공동중개 제안 수락",
    confirm: "수락",
    done: "제안을 수락했습니다. 아래 목록에서 이 매물을 후보로 담을 수 있습니다.",
    message: (office) => `${office}의 제안을 수락합니다. ${OFFER_LIMIT_COPY}`,
  },
  decline: {
    title: "공동중개 제안 거절",
    confirm: "거절",
    done: "제안을 거절했습니다.",
    message: (office) => `${office}의 제안을 거절합니다. 거절한 뒤에는 다시 수락할 수 없습니다.`,
  },
  withdraw: {
    title: "공동중개 끝내기",
    confirm: "끝내기",
    done: "공동중개를 끝냈습니다.",
    message: (office) =>
      `${office}에서 받은 매물의 공동중개를 끝냅니다. 승인자의 답을 기다리는 방문 신청은 마감되고, 확정된 방문은 그대로 남습니다.`,
  },
};

function dealText(deal: SharedProperty["deals"][number]): string {
  const amounts = [
    typeof deal.salePrice === "number" ? formatKrw(deal.salePrice) : null,
    typeof deal.depositAmount === "number" ? `보증금 ${formatKrw(deal.depositAmount)}` : null,
    typeof deal.monthlyRentAmount === "number" ? `월세 ${formatKrw(deal.monthlyRentAmount)}` : null,
  ].filter((item) => item !== null);
  return `${dealTypeLabel(deal.dealType)}${amounts.length > 0 ? ` ${amounts.join(" / ")}` : ""}`;
}

function SharedPropertyDialog({ offer, onClose }: { offer: ReceivedOffer; onClose: () => void }) {
  const query = useQuery({
    queryKey: ["visit", "shared-property", offer.offerId],
    queryFn: ({ signal }) => fetchSharedProperty(offer.offerId, signal),
  });
  return (
    <Modal
      isOpen
      size="form"
      title="공유받은 매물 정보"
      onClose={onClose}
      footer={
        <Button variant="cancel" onClick={onClose}>
          닫기
        </Button>
      }
    >
      {query.isError ? (
        <FormAlert>{describeOfferError(query.error, "매물 정보를 불러오지 못했습니다.")}</FormAlert>
      ) : (
        <QueryGate query={query} loadingLabel="매물 정보를 불러오는 중입니다.">
          {(data) => (
            <DetailList
              items={[
                { label: "사무소", value: data.ownerOfficeName },
                { label: "매물", value: data.propertyName },
                { label: "종류", value: data.categoryName },
                { label: "주소", value: data.propertyAddress || "-" },
                {
                  label: "상세주소",
                  value: data.shareItems.includes("ADDRESS_DETAIL")
                    ? data.addressDetail || "입력되지 않음"
                    : "공유하지 않음",
                },
                {
                  label: "거래",
                  value:
                    data.deals.length === 0
                      ? "진행 중인 거래 없음"
                      : `${data.deals.map(dealText).join(", ")}${
                          data.shareItems.includes("PRICE") ? "" : " (금액은 공유하지 않음)"
                        }`,
                },
              ]}
            />
          )}
        </QueryGate>
      )}
    </Modal>
  );
}

/** 다른 사무소에서 받은 공동중개 제안. 서버가 제안 방식을 쓰거나 남은 제안이 있을 때만 보인다. */
export function ReceivedOffersSection({ isReadOnly }: { isReadOnly: boolean }) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(0);
  const [target, setTarget] = useState<{ offer: ReceivedOffer; answer: OfferAnswer } | null>(null);
  const [shared, setShared] = useState<ReceivedOffer | null>(null);
  const query = useQuery({
    queryKey: ["visit", "received-offers", page],
    queryFn: ({ signal }) => listReceivedOffers(page, signal),
  });
  const answer = useMutation({
    retry: false,
    mutationFn: (input: { offer: ReceivedOffer; answer: OfferAnswer }) =>
      answerOffer(input.offer.offerId, input.answer),
    onSettled: async () => {
      setTarget(null);
      await queryClient.invalidateQueries({ queryKey: visitKeys.all });
    },
  });
  if (page === 0 && (!query.data || (!query.data.enabled && query.data.items.length === 0))) {
    if (!query.isError) return null;
  }
  function ask(offer: ReceivedOffer, next: OfferAnswer) {
    answer.reset();
    setTarget({ offer, answer: next });
  }
  const copy = target ? ANSWER_COPY[target.answer] : ANSWER_COPY.accept;
  return (
    <Card>
      <section aria-labelledby="received-offers-title" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="received-offers-title" className="text-h3 font-semibold text-ink">
            받은 공동중개 제안
          </h2>
          <p className="text-caption text-ink-2">{OFFER_LIMIT_COPY}</p>
        </div>
        {answer.isSuccess ? (
          <FormNotice>{ANSWER_COPY[answer.variables.answer].done}</FormNotice>
        ) : null}
        {answer.isError ? (
          <FormAlert>{describeOfferError(answer.error, "답을 보내지 못했습니다.")}</FormAlert>
        ) : null}
        <QueryGate query={query} loadingLabel="받은 제안을 불러오는 중입니다.">
          {(data) => (
            <>
              {data.items.length === 0 ? (
                <EmptyState title="받은 제안이 없습니다." />
              ) : (
                <ul aria-label="받은 제안 목록" className="flex flex-col">
                  {data.items.map((offer) => (
                    <li
                      key={offer.offerId}
                      className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
                    >
                      <div className="flex min-w-0 flex-col gap-1">
                        <span className="flex flex-wrap items-center gap-2 text-body font-semibold text-ink">
                          <span className="min-w-0 break-words">{offer.ownerOfficeName}</span>
                          <Badge tone={OFFER_STATE[offer.state]?.tone ?? "gray"} statusGroup={null}>
                            {OFFER_STATE[offer.state]?.label ?? "확인 필요"}
                          </Badge>
                        </span>
                        <span className="text-caption text-ink-2">
                          {offer.region ? `${offer.region} · ` : ""}
                          {offer.categoryName}
                          {offer.dealTypes.length > 0
                            ? ` · ${offer.dealTypes.map(dealTypeLabel).join(", ")}`
                            : ""}
                        </span>
                        <span className="text-caption text-ink-2">
                          {labelOf(GRANT_SCOPE_LABEL, offer.scope)} ·{" "}
                          {shareItemsText(offer.shareItems)}
                          {offer.expiresAt
                            ? ` · 허용 만료 ${formatSeoulDateTime(offer.expiresAt)}`
                            : ""}
                        </span>
                        {offer.state === "PENDING" ? (
                          <span className="text-caption text-ink-2">
                            {formatSeoulDateTime(offer.respondBy)}까지 답할 수 있음
                            {offer.canRespond ? "" : " · 사무소 전체에 온 제안은 대표가 답합니다"}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {offer.state === "PENDING" && offer.canRespond ? (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={isReadOnly}
                              aria-label={`${offer.ownerOfficeName} 제안 거절`}
                              onClick={() => ask(offer, "decline")}
                            >
                              거절
                            </Button>
                            <Button
                              variant="outlined"
                              size="sm"
                              disabled={isReadOnly}
                              aria-label={`${offer.ownerOfficeName} 제안 수락`}
                              onClick={() => ask(offer, "accept")}
                            >
                              수락
                            </Button>
                          </>
                        ) : null}
                        {offer.state === "ACCEPTED" ? (
                          <>
                            <Button
                              variant="outlined"
                              size="sm"
                              aria-label={`${offer.ownerOfficeName} 매물 정보 보기`}
                              onClick={() => setShared(offer)}
                            >
                              매물 정보
                            </Button>
                            {offer.canRespond ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={isReadOnly}
                                aria-label={`${offer.ownerOfficeName} 공동중개 끝내기`}
                                onClick={() => ask(offer, "withdraw")}
                              >
                                끝내기
                              </Button>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <OfferPager page={page} hasNext={data.hasNext} onChange={setPage} />
            </>
          )}
        </QueryGate>
      </section>
      <ConfirmDialog
        isOpen={target !== null}
        title={copy.title}
        message={copy.message(target?.offer.ownerOfficeName ?? "")}
        confirmLabel={copy.confirm}
        isPending={answer.isPending}
        onConfirm={() => {
          // 확인창을 연 뒤 읽기 전용으로 바뀌었으면 보내지 않는다.
          if (isReadOnly) setTarget(null);
          else if (target) answer.mutate(target);
        }}
        onCancel={() => setTarget(null)}
      />
      {shared ? <SharedPropertyDialog offer={shared} onClose={() => setShared(null)} /> : null}
    </Card>
  );
}
