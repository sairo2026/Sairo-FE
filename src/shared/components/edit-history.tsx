"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { z } from "zod";
import { ApiError, apiFetch, withQuery } from "@/shared/api/client";
import { describeWait } from "@/shared/components/feedback/wait-button";
import { Button } from "@/shared/components/ui/button";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useApprovedMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { useWorkFeature } from "@/shared/session/work-features";

type Target = { targetType: "CUSTOMER" | "PROPERTY"; targetId: number };

const PAGE_SIZE = 25;

const EditHistorySchema = z.object({
  items: z.array(
    z.object({
      version: z.number(),
      actorMembershipId: z.number(),
      editedAt: z.iso.datetime({ offset: true }),
      changedFields: z.array(z.string()),
    }),
  ),
  page: z.number(),
  size: z.number(),
  totalElements: z.number(),
});

const FIELD_NAME: Record<string, string> = {
  name: "이름",
  managingMembershipId: "담당자",
  memo: "메모",
  phone: "전화번호",
  secondaryPhone: "보조 전화번호",
  email: "이메일",
  dataSource: "개인정보 수집 경로",
  processingBasis: "개인정보 처리 근거",
  dataPurpose: "개인정보 이용 목적",
  retentionUntil: "개인정보 보관 기한",
  address: "주소",
  addressDetail: "상세 주소",
  buildingName: "건물명",
  exclusiveAreaSqm: "전용면적",
  commonAreaSqm: "공용면적",
  supplyAreaSqm: "공급면적",
  landAreaSqm: "대지면적",
  grossFloorAreaSqm: "연면적",
  areaSource: "면적 출처",
  areaSourceDate: "면적 기준일",
  moveInDate: "입주 가능일",
  moveInNegotiable: "입주일 협의",
  maintenanceFeeAmount: "관리비",
  maintenanceFeeItems: "관리비 포함 항목",
  occupancyStatus: "점유 상태",
  description: "설명",
  referenceLeaseEndDate: "참고 임대차 만기",
  referenceLeaseEndSource: "참고 만기 출처",
  duplicateOverrideReason: "중복 등록 사유",
  registrationStage: "등록 단계",
};

/** 모르는 항목의 내부 이름은 보이지 않고 한 번만 묶어 적는다. */
function fieldNames(fields: readonly string[]): string {
  return [...new Set(fields.map((field) => FIELD_NAME[field] ?? "그 밖의 항목"))].join(", ");
}

function describeFailure(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return "수정 이력은 사무소 대표만 볼 수 있습니다.";
  }
  if (error instanceof ApiError && error.status === 429) {
    const seconds = error.retryAfterSeconds ?? 0;
    return `요청이 많아 수정 이력을 불러오지 못했습니다. ${seconds > 0 ? describeWait(seconds) : "잠시"} 뒤에 다시 시도해 주세요.`;
  }
  return "수정 이력을 불러오지 못했습니다.";
}

/** 기본 정보를 누가 언제 고쳤는지. 대표에게만, 이력을 제공하는 서버에서만 보인다. 입력값은 서버가 보관하지 않는다. */
export function EditHistory(target: Target) {
  const { role, context } = useOfficeAccess();
  // 이 이력은 기능 목록의 값과 관계없이, 기능 목록을 알려 주기 시작한 서버부터 제공된다.
  const { status } = useWorkFeature("listFilters");
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (role !== "OWNER" || context.officeId === null || status !== "on") return null;
  return (
    <section
      aria-label="기본 정보 수정 이력"
      className="flex min-w-0 flex-col items-start gap-3 rounded-control border border-line p-4"
    >
      <Button
        variant="outlined"
        size="sm"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
      >
        {open ? "수정 이력 접기" : "수정 이력 보기"}
      </Button>
      {open ? (
        <div id={panelId} className="flex w-full min-w-0 flex-col items-start gap-3">
          <p className="text-caption text-ink-2">
            바뀐 항목과 고친 사람, 시각만 남습니다. 바뀌기 전후의 내용은 보관하지 않습니다.
          </p>
          <EditList key={`${target.targetType}:${target.targetId}`} {...target} />
        </div>
      ) : null}
    </section>
  );
}

function EditList({ targetType, targetId }: Target) {
  const { context } = useOfficeAccess();
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  const members = useApprovedMembers();
  const query = useInfiniteQuery({
    queryKey: ["work-edits", epoch, context.officeId, targetType, targetId],
    queryFn: ({ pageParam, signal }) =>
      apiFetch(
        withQuery(`/api/work/edits/${targetType}/${targetId}`, {
          page: pageParam,
          size: PAGE_SIZE,
        }),
        { schema: EditHistorySchema, signal },
      ),
    initialPageParam: 0,
    getNextPageParam: (last) =>
      (last.page + 1) * last.size < last.totalElements ? last.page + 1 : undefined,
    // 접었다 펴면 그사이 고친 기록까지 새로 받는다.
    gcTime: 0,
    staleTime: 0,
  });
  if (query.isPending) {
    return (
      <p role="status" className="text-caption text-ink-2">
        수정 이력을 불러오고 있습니다.
      </p>
    );
  }
  // 쪽을 넘기는 사이 새 기록이 앞에 생기면 같은 기록이 두 번 올 수 있다.
  const entries = [
    ...new Map(
      (query.data?.pages.flatMap((page) => page.items) ?? []).map((item) => [item.version, item]),
    ).values(),
  ];
  const nameOf = (id: number) => {
    const name = members.data?.find((member) => member.membershipId === id)?.displayName;
    if (name) return `${name}님`;
    return members.data ? "이전 구성원" : "구성원";
  };
  return (
    <>
      {entries.length > 0 ? (
        <ol
          aria-label="기본 정보 수정 이력"
          className="flex w-full min-w-0 flex-col divide-y divide-line"
        >
          {entries.map((entry) => (
            <li key={entry.version} className="flex min-w-0 flex-col gap-1 py-3">
              <p className="min-w-0 break-words text-body text-ink">
                {fieldNames(entry.changedFields)}
              </p>
              <p className="min-w-0 break-words text-caption text-ink-2">
                {formatSeoulDateTime(entry.editedAt)} · {nameOf(entry.actorMembershipId)}이 수정
              </p>
            </li>
          ))}
        </ol>
      ) : query.isError ? null : (
        <p role="status" className="text-caption text-ink-2">
          남아 있는 수정 이력이 없습니다.
        </p>
      )}
      {query.isError ? (
        <p role="alert" className="text-caption text-status-danger-text">
          {describeFailure(query.error)}{" "}
          <button
            type="button"
            className="underline clickable-link"
            onClick={() =>
              void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())
            }
          >
            다시 불러오기
          </button>
        </p>
      ) : query.hasNextPage ? (
        <Button
          variant="ghost"
          size="sm"
          isLoading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          이전 이력 더 보기
        </Button>
      ) : null}
    </>
  );
}
