"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SearchField } from "@/shared/components/ui/search-field";
import { SelectField } from "@/shared/components/ui/select-field";
import { formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { addCandidate, fetchCoordination } from "../api/visit.api";
import { useCoordinationList, useReceivedGrants, visitKeys } from "../hooks/visit-queries";
import { CANDIDATE_ADDABLE_STATUSES, MAX_CANDIDATES, labelOf, statusLabel } from "../model/labels";
import { describeVisitError } from "../model/messages";
import { GRANT_SCOPE_LABEL } from "../model/request-labels";

const COORDINATION_CHOICE_SIZE = 100;

export function ReceivedGrantsScreen() {
  const { role, isReadOnly } = useOfficeAccess();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [keyword, setKeyword] = useState("");
  const [coordinationId, setCoordinationId] = useState("");
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const grants = useReceivedGrants(keyword);
  // 후보를 담을 수 있는 상태(조율 상세의 후보 추가와 같은 집합)만 서버가 거르고, 가장 최근에 바뀐 100건까지만 받는다.
  const coordinations = useCoordinationList({
    status: CANDIDATE_ADDABLE_STATUSES.join(","),
    page: 0,
    size: COORDINATION_CHOICE_SIZE,
  });
  const target = useQuery({
    queryKey: visitKeys.detail(Number(coordinationId)),
    queryFn: () => fetchCoordination(Number(coordinationId)),
    enabled: coordinationId !== "",
  });
  const add = useMutation({
    mutationFn: (propertyId: number) => addCandidate(Number(coordinationId), { propertyId }),
    onSuccess: async () => {
      setError(undefined);
      setNotice("후보 매물로 담았습니다.");
      await queryClient.invalidateQueries({ queryKey: visitKeys.all });
    },
    onError: (caught) => {
      setNotice(undefined);
      setError(describeVisitError(caught, "후보로 담지 못했습니다."));
    },
  });

  if (role === "DEPUTY") {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="허용받은 매물" />
        <EmptyState
          title="이 화면은 이 계정에는 제공되지 않습니다."
          description="허용받은 매물은 대표 또는 권한이 있는 직원이 봅니다."
        />
      </div>
    );
  }
  const openOptions = (coordinations.data?.items ?? []).map((item) => ({
    value: String(item.coordinationId),
    label: [
      item.customerName,
      statusLabel(item.status),
      `${formatSeoulDate(item.periodStartDate)} ~ ${formatSeoulDate(item.periodEndDate)}`,
      item.candidatePropertyCount >= MAX_CANDIDATES
        ? `후보 매물 ${item.candidatePropertyCount}개 (가득 참)`
        : `후보 매물 ${item.candidatePropertyCount}개`,
    ].join(" · "),
  }));
  // 목록의 후보 수 라벨과 100건 초과 안내는 고르는 데 참고하는 표시일 뿐, 담기 가능 여부는 아래 상세 조회로만 정한다.
  // 목록을 받지 못한 상태(오류)의 총 건수는 믿지 않는다.
  const hiddenCoordinations = coordinations.isSuccess
    ? Math.max(0, coordinations.data.totalElements - coordinations.data.items.length)
    : 0;
  // 담기 가능 판정에 쓰는 상세 값은 방금 성공적으로 받은 것일 때만 믿는다.
  // 다시 받는 중이거나 다시 받기에 실패했거나 이전 조율의 값이 남아 있으면 data가 있어도 '미확인'이다.
  const targetSelected = coordinationId !== "";
  const targetConfirmed =
    targetSelected &&
    target.isSuccess &&
    !target.isFetching &&
    !target.isError &&
    !target.isPlaceholderData;
  const confirmedTarget = targetConfirmed ? target.data : undefined;
  const included = new Set(
    confirmedTarget?.candidateProperties.map((item) => item.propertyId) ?? [],
  );
  const candidateCount = confirmedTarget?.candidateProperties.length ?? 0;
  const targetChecking = targetSelected && (target.isPending || target.isFetching);
  const targetFailed = targetSelected && target.isError && !target.isFetching;
  // 목록을 받은 뒤 상태가 바뀌어 후보를 담을 수 없게 된 조율이면 눌러 보기 전에 막고 이유를 알린다.
  const targetNotAddable =
    confirmedTarget !== undefined && !CANDIDATE_ADDABLE_STATUSES.includes(confirmedTarget.status);
  const targetFull = confirmedTarget !== undefined && candidateCount >= MAX_CANDIDATES;
  const addBlocked =
    isReadOnly || !targetConfirmed || targetNotAddable || targetFull || add.isPending;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="허용받은 매물"
        description="다른 사무소가 방문 신청을 허용한 매물을 보고 후보 매물로 담습니다."
      />
      <Card>
        <div className="flex flex-col gap-4">
          <FormNotice>
            상세주소는 확정 신청이 생긴 뒤에만 조율 상세에서 보이고 승인자 이름, 연락처, 조건 값은
            보이지 않습니다. 허용이 회수되거나 만료된 후보 매물은 신청 대상이 아닙니다.
          </FormNotice>
          <SearchField
            label="허용받은 매물 검색"
            placeholder="매물명을 입력해 주세요."
            value={draft}
            onValueChange={setDraft}
            onSearch={() => setKeyword(draft.trim())}
          />
          <SelectField
            label="담을 조율"
            value={coordinationId}
            options={[{ value: "", label: "조율을 선택해 주세요" }, ...openOptions]}
            onValueChange={(value) => {
              setCoordinationId(value);
              setNotice(undefined);
              setError(undefined);
            }}
          />
          {coordinations.isError ? (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-caption text-danger">
                {describeVisitError(coordinations.error, "조율 목록을 불러오지 못했습니다.")}
              </p>
              <Button size="sm" variant="outlined" onClick={() => void coordinations.refetch()}>
                조율 목록 다시 불러오기
              </Button>
            </div>
          ) : null}
          {hiddenCoordinations > 0 ? (
            <FormNotice>
              조율이 많아 최근에 바뀐 {coordinations.data?.items.length}건만 보입니다. 표시된 조율
              안에서만 고를 수 있습니다. 더 오래된 조율은 방문 조율 목록에서 해당 조율을 열어 확인해
              주세요.
            </FormNotice>
          ) : null}
          {targetChecking ? (
            <p role="status" className="text-caption text-ink-2">
              조율 정보를 확인하는 중입니다.
            </p>
          ) : null}
          {targetFailed ? (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-caption text-danger">
                {describeVisitError(target.error, "조율 정보를 불러오지 못했습니다.")}
              </p>
              <Button size="sm" variant="outlined" onClick={() => void target.refetch()}>
                다시 시도
              </Button>
            </div>
          ) : null}
          {targetNotAddable ? (
            <FormNotice>이 조율은 지금 상태에서는 후보 매물을 담을 수 없습니다.</FormNotice>
          ) : null}
          {targetFull && !targetNotAddable ? (
            <FormNotice>
              이 조율은 후보 매물이 {MAX_CANDIDATES}개로 가득 차 더 담을 수 없습니다.
            </FormNotice>
          ) : null}
          {notice ? <FormNotice>{notice}</FormNotice> : null}
          {error ? <FormAlert>{error}</FormAlert> : null}
          <QueryGate query={grants} loadingLabel="허용받은 매물을 불러오는 중입니다.">
            {(data) =>
              data.items.length === 0 ? (
                <EmptyState
                  title="허용받은 매물이 없습니다."
                  description="다른 사무소가 방문 신청을 허용하면 이곳에 나타납니다."
                />
              ) : (
                <ul className="flex flex-col">
                  {data.items.map((item) => {
                    const isIncluded = included.has(item.propertyId);
                    return (
                      <li
                        key={item.grantId}
                        className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
                      >
                        <div className="flex flex-col gap-1">
                          <span className="flex flex-wrap items-center gap-2 text-body font-semibold text-ink">
                            {item.propertyName}
                            <Badge tone="teal">{item.ownerOfficeName}</Badge>
                            <Badge tone="gray">{labelOf(GRANT_SCOPE_LABEL, item.scope)}</Badge>
                          </span>
                          <span className="text-caption text-ink-2">
                            {item.propertyAddress} · {item.categoryName}
                          </span>
                          <span className="text-caption text-ink-2">
                            출입승인 {formatSeoulDateTime(item.approvalValidUntil)}까지
                            {item.grantExpiresAt
                              ? ` · 허용 만료 ${formatSeoulDateTime(item.grantExpiresAt)}`
                              : " · 허용 만료 없음"}
                          </span>
                          <span className="text-caption text-ink-2">
                            {item.conditionRegistered
                              ? `승인자 조건 등록됨${item.conditionAppliesUntil ? ` · 적용 ${formatSeoulDateTime(item.conditionAppliesUntil)}까지` : ""}`
                              : "승인자 조건이 아직 등록되지 않았습니다."}
                          </span>
                        </div>
                        {isIncluded ? (
                          <Badge tone="gray">이미 담김</Badge>
                        ) : (
                          <Button
                            size="sm"
                            variant="outlined"
                            disabled={addBlocked}
                            isLoading={add.isPending && add.variables === item.propertyId}
                            aria-label={`${item.propertyName} 후보로 담기`}
                            onClick={() => add.mutate(item.propertyId)}
                          >
                            후보로 담기
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )
            }
          </QueryGate>
        </div>
      </Card>
    </div>
  );
}
