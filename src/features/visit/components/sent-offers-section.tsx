"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog, Modal } from "@/shared/components/ui/modal";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { cancelOffer, listOfferEvents, listSentOffers } from "../api/cobrokerage.api";
import type { SentOffer } from "../api/cobrokerage.api";
import { visitKeys } from "../hooks/visit-queries";
import {
  OFFER_EVENT_LABEL,
  OFFER_SIDE_LABEL,
  OFFER_STATE,
  describeOfferError,
  shareItemsText,
} from "../model/cobrokerage";
import { labelOf } from "../model/labels";
import { GRANT_SCOPE_LABEL } from "../model/request-labels";
import { OfferPager } from "./offer-pager";

export function useSentOffers(
  propertyId: number,
  approvalId: number,
  page: number,
  enabled = true,
) {
  return useQuery({
    enabled,
    queryKey: ["visit", "sent-offers", propertyId, approvalId, page],
    queryFn: ({ signal }) => listSentOffers(propertyId, approvalId, page, signal),
  });
}

function OfferHistory({
  propertyId,
  approvalId,
  offer,
  onClose,
}: {
  propertyId: number;
  approvalId: number;
  offer: SentOffer;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: ["visit", "offer-events", offer.offerId],
    queryFn: ({ signal }) => listOfferEvents(propertyId, approvalId, offer.offerId, signal),
  });
  return (
    <Modal
      isOpen
      size="form"
      title={`${offer.granteeOfficeName} 제안 이력`}
      onClose={onClose}
      footer={
        <Button variant="cancel" onClick={onClose}>
          닫기
        </Button>
      }
    >
      <QueryGate query={query} loadingLabel="제안 이력을 불러오는 중입니다.">
        {(data) => (
          <ol className="flex flex-col">
            {data.items.map((event) => (
              <li
                key={`${event.eventType}-${event.occurredAt}`}
                className="flex flex-col gap-1 border-b border-line py-3"
              >
                <span className="text-body font-semibold text-ink">
                  {OFFER_EVENT_LABEL[event.eventType] ?? "상태 바뀜"}
                </span>
                <span className="text-caption text-ink-2">
                  {OFFER_SIDE_LABEL[event.side] ?? "알 수 없음"}
                  {event.actorName ? ` ${event.actorName}` : ""} ·{" "}
                  {formatSeoulDateTime(event.occurredAt)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </QueryGate>
    </Modal>
  );
}

/** 이 출입승인으로 보낸 공동중개 제안. 서버가 제안 방식을 쓰거나 남은 제안이 있을 때만 보인다. */
export function SentOffersSection({
  propertyId,
  approvalId,
  isReadOnly,
}: {
  propertyId: number;
  approvalId: number;
  isReadOnly: boolean;
}) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(0);
  const [target, setTarget] = useState<SentOffer | null>(null);
  const [history, setHistory] = useState<SentOffer | null>(null);
  const query = useSentOffers(propertyId, approvalId, page);
  const cancel = useMutation({
    retry: false,
    mutationFn: (offer: SentOffer) => cancelOffer(propertyId, approvalId, offer.offerId),
    onSettled: async () => {
      setTarget(null);
      await queryClient.invalidateQueries({ queryKey: visitKeys.all });
    },
  });
  if (page === 0 && (!query.data || (!query.data.enabled && query.data.items.length === 0))) {
    if (!query.isError) return null;
  }
  return (
    <Card>
      <section aria-labelledby="sent-offers-title" className="flex flex-col gap-4">
        <h2 id="sent-offers-title" className="text-h3 font-semibold text-ink">
          보낸 공동중개 제안
        </h2>
        {cancel.isSuccess ? <FormNotice>제안을 취소했습니다.</FormNotice> : null}
        {cancel.isError ? (
          <FormAlert>{describeOfferError(cancel.error, "제안을 취소하지 못했습니다.")}</FormAlert>
        ) : null}
        <QueryGate query={query} loadingLabel="보낸 제안을 불러오는 중입니다.">
          {(data) => (
            <>
              {data.items.length === 0 ? (
                <EmptyState title="보낸 제안이 없습니다." />
              ) : (
                <ul aria-label="보낸 제안 목록" className="flex flex-col">
                  {data.items.map((offer) => (
                    <li
                      key={offer.offerId}
                      className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
                    >
                      <div className="flex min-w-0 flex-col gap-1">
                        <span className="flex flex-wrap items-center gap-2 text-body font-semibold text-ink">
                          <span className="min-w-0 break-words">{offer.granteeOfficeName}</span>
                          <Badge tone={OFFER_STATE[offer.state]?.tone ?? "gray"} statusGroup={null}>
                            {OFFER_STATE[offer.state]?.label ?? "확인 필요"}
                          </Badge>
                        </span>
                        <span className="text-caption text-ink-2">
                          {labelOf(GRANT_SCOPE_LABEL, offer.scope)} ·{" "}
                          {shareItemsText(offer.shareItems)}
                          {offer.offeredByName ? ` · 제안 ${offer.offeredByName}` : ""}
                        </span>
                        <span className="text-caption text-ink-2">
                          {offer.state === "PENDING"
                            ? `${formatSeoulDateTime(offer.respondBy)}까지 답할 수 있음`
                            : `제안 ${formatSeoulDateTime(offer.offeredAt)}`}
                          {offer.expiresAt
                            ? ` · 허용 만료 ${formatSeoulDateTime(offer.expiresAt)}`
                            : ""}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`${offer.granteeOfficeName} 제안 이력`}
                          onClick={() => setHistory(offer)}
                        >
                          이력
                        </Button>
                        {offer.state === "PENDING" ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={isReadOnly}
                            aria-label={`${offer.granteeOfficeName} 제안 취소`}
                            onClick={() => {
                              cancel.reset();
                              setTarget(offer);
                            }}
                          >
                            제안 취소
                          </Button>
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
        title="공동중개 제안 취소"
        message={`${target?.granteeOfficeName ?? ""}에 보낸 제안을 취소합니다. 상대 사무소는 이 제안에 더 답할 수 없습니다.`}
        confirmLabel="제안 취소"
        cancelLabel="닫기"
        isPending={cancel.isPending}
        onConfirm={() => {
          if (target) cancel.mutate(target);
        }}
        onCancel={() => setTarget(null)}
      />
      {history ? (
        <OfferHistory
          propertyId={propertyId}
          approvalId={approvalId}
          offer={history}
          onClose={() => setHistory(null)}
        />
      ) : null}
    </Card>
  );
}
