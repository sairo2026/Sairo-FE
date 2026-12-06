"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Badge } from "@/shared/components/ui/badge";
import { Breadcrumb } from "@/shared/components/ui/breadcrumb";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Chip } from "@/shared/components/ui/chip";
import { readRequestNotice } from "../api/request.api";
import { useRequestNotices, useVisitRequests } from "../hooks/request-queries";
import { useCoordinationDetail, visitKeys } from "../hooks/visit-queries";
import { describeVisitError } from "../model/messages";
import { formatVisitRange } from "../model/time";
import {
  NOTICE_TYPE_DESCRIPTION,
  NOTICE_TYPE_LABEL,
  REQUEST_KIND_LABEL,
  REQUEST_STATUS_FILTERS,
  REQUEST_STATUS_LABEL,
  isRequestStatusFilter,
} from "../model/request-labels";
import { describeRequestStatusReason } from "../model/revalidation-reasons";
import { RequestStatusBadge, WithdrawButton } from "./request-section";
import { RevalidationFailureNote } from "./revalidation-failure-note";

function NoticePanel({ requestIds }: { requestIds: number[] }) {
  const query = useRequestNotices();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();
  // 날짜 표시의 연도 생략 기준. 화면을 연 시각의 앱 시계로 정한다.
  const [now] = useState(() => Date.now());
  const mutation = useMutation({
    mutationFn: (noticeId: number) => readRequestNotice(noticeId),
    onSuccess: async () => {
      setError(undefined);
      await queryClient.invalidateQueries({ queryKey: visitKeys.all });
    },
    onError: (caught) => setError(describeVisitError(caught, "알림을 확인 처리하지 못했습니다.")),
  });
  return (
    <section className="flex flex-col gap-3" aria-labelledby="notices-title">
      <h2 id="notices-title" className="text-h3 font-semibold text-ink">
        마감·선택 결과 알림
      </h2>
      <p className="text-caption text-ink-2">
        알림은 사이로 안에서만 전달되며 문자나 이메일, 카카오 알림은 보내지 않습니다.
      </p>
      <QueryGate query={query} loadingLabel="알림을 불러오는 중입니다.">
        {(data) => {
          const items = data.items.filter((item) => requestIds.includes(item.requestId));
          if (items.length === 0) {
            return <EmptyState title="받은 알림이 없습니다." />;
          }
          return (
            <ul className="flex flex-col gap-3">
              {items.map((item) => (
                <li
                  key={item.noticeId}
                  className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3"
                >
                  <div className="flex flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2 text-body font-semibold text-ink">
                      {NOTICE_TYPE_LABEL[item.noticeType] ?? item.noticeType}
                      {item.readAt ? null : <Badge tone="blue">새 알림</Badge>}
                    </span>
                    <span className="text-caption text-ink-2">
                      {NOTICE_TYPE_DESCRIPTION[item.noticeType] ?? ""}
                    </span>
                    <span className="text-caption text-muted">
                      {formatVisitRange(item.createdAt, null, false, now)}
                    </span>
                  </div>
                  {item.readAt ? null : (
                    <Button
                      size="sm"
                      variant="ghost"
                      isLoading={mutation.isPending && mutation.variables === item.noticeId}
                      aria-label={`${NOTICE_TYPE_LABEL[item.noticeType] ?? item.noticeType} 알림 확인`}
                      onClick={() => mutation.mutate(item.noticeId)}
                    >
                      확인
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          );
        }}
      </QueryGate>
      {error ? <FormAlert>{error}</FormAlert> : null}
    </section>
  );
}

function ReasonLine({ status, reason }: { status: string; reason: string | null | undefined }) {
  const text = describeRequestStatusReason(status, reason);
  return text ? <span className="text-caption text-ink-2">사유 {text}</span> : null;
}

export function RequestStatusScreen({
  coordinationId,
  initialStatus,
}: {
  coordinationId: number;
  initialStatus?: string;
}) {
  const requests = useVisitRequests(coordinationId);
  const detail = useCoordinationDetail(coordinationId);
  const [filter, setFilter] = useState<string>(
    isRequestStatusFilter(initialStatus) ? initialStatus : "",
  );
  // 날짜 표시의 연도 생략 기준. 화면을 연 시각의 앱 시계로 정한다.
  const [now] = useState(() => Date.now());
  const nameOf = (candidateId: number) =>
    detail.data?.candidateProperties.find((item) => item.candidatePropertyId === candidateId)
      ?.propertyName ?? `후보 ${candidateId}`;
  return (
    <div className="flex flex-col gap-6">
      {/* 조율 상세 화면과 같은 헤더 규격(경로, 제목 줄 가운데 맞춤 버튼, 설명 14)이다. */}
      <header className="flex flex-col gap-2">
        <Breadcrumb
          items={[
            { label: "방문 조율", href: "/coordinations" },
            { label: "조율 상세", href: `/coordinations/${coordinationId}` },
            { label: "신청 현황" },
          ]}
        />
        <div className="flex items-center justify-between gap-4">
          <h1 className="min-w-0 text-h1 font-bold text-ink">방문 신청 현황</h1>
          <Link
            href={`/coordinations/${coordinationId}`}
            className="inline-flex h-10 shrink-0 items-center rounded-control border border-line bg-white px-4 text-body font-semibold text-ink clickable-control"
          >
            조율 상세
          </Link>
        </div>
        <p className="text-caption text-ink-2">
          신청 대기와 종결된 신청, 마감과 선택 결과 알림을 확인합니다.
        </p>
      </header>
      <QueryGate query={requests} loadingLabel="신청 현황을 불러오는 중입니다.">
        {(data) => {
          const visible = data.items.filter((item) => item.status !== "SELECTED");
          const counts = REQUEST_STATUS_FILTERS.map((status) => ({
            status,
            count: visible.filter((item) => item.status === status).length,
          }));
          const shown = filter ? visible.filter((item) => item.status === filter) : visible;
          return (
            <>
              <Card tone="panel">
                <div className="flex flex-col gap-4">
                  <div className="flex flex-wrap gap-2" role="group" aria-label="신청 상태 필터">
                    <Chip isSelected={filter === ""} onClick={() => setFilter("")}>
                      전체 {visible.length}
                    </Chip>
                    {counts.map((entry) => (
                      <Chip
                        key={entry.status}
                        isSelected={filter === entry.status}
                        onClick={() => setFilter(entry.status)}
                      >
                        {REQUEST_STATUS_LABEL[entry.status]} {entry.count}
                      </Chip>
                    ))}
                  </div>
                  <p className="text-caption text-ink-2">
                    재검증에 실패한 신청은 종결되며 다시 신청하려면 새 신청을 내야 합니다. 시간이
                    마감된 신청도 자동으로 승격되지 않습니다.
                  </p>
                  {shown.length === 0 ? (
                    <EmptyState title="표시할 신청이 없습니다." />
                  ) : (
                    <ul className="flex flex-col">
                      {shown.map((item) => (
                        <li
                          key={item.requestId}
                          className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
                        >
                          <div className="flex flex-col gap-1">
                            <span className="flex flex-wrap items-center gap-2 text-body font-semibold text-ink">
                              {nameOf(item.candidatePropertyId)}
                              {item.crossOffice ? (
                                <Badge tone="teal">허용받은 사무소 매물</Badge>
                              ) : null}
                              {item.requestKind ? (
                                <span className="text-caption font-normal text-ink-2">
                                  {REQUEST_KIND_LABEL[item.requestKind] ?? item.requestKind}
                                </span>
                              ) : null}
                            </span>
                            <span className="text-caption text-ink-2">
                              {formatVisitRange(
                                item.requestedStartAt,
                                item.requestedEndAt,
                                false,
                                now,
                              )}{" "}
                              · 제출 {formatVisitRange(item.submittedAt, null, false, now)}
                            </span>
                            {item.status === "REVALIDATION_FAILED" ? (
                              <RevalidationFailureNote
                                requestId={item.requestId}
                                statusReason={item.statusReason}
                              />
                            ) : (
                              <ReasonLine status={item.status} reason={item.statusReason} />
                            )}
                          </div>
                          <span className="flex items-center gap-2">
                            <RequestStatusBadge status={item.status} />
                            <WithdrawButton request={item} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Card>
              <Card tone="panel">
                <NoticePanel requestIds={data.items.map((item) => item.requestId)} />
              </Card>
            </>
          );
        }}
      </QueryGate>
    </div>
  );
}
