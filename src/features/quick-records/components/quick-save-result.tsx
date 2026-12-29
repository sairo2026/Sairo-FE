"use client";

import Link from "next/link";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import type { QuickCustomer, QuickProperty } from "../api/wire";

export type QuickSaved =
  { target: "customer"; record: QuickCustomer } | { target: "property"; record: QuickProperty };

const LINK_CLASS = "font-semibold text-primary underline clickable-link";

/** 저장한 기록과 같은 번호의 기존 고객. 자동으로 합치지 않고 확인할 곳만 알려 준다. */
export function QuickSaveResult({
  saved,
  onNavigate,
}: {
  saved: QuickSaved;
  onNavigate: () => void;
}) {
  const { record } = saved;
  const samePhone = saved.target === "customer" ? saved.record.samePhoneCustomers : [];
  const hasMore = saved.target === "customer" ? saved.record.samePhoneHasMore : false;
  // 값이 없는 서버에서는 더 있는지 알 수 없어 보이는 고객이 전부라고 하지 않는다.
  const hasMoreNotice =
    hasMore === false
      ? null
      : hasMore
        ? "같은 연락처의 고객이 더 있습니다. 고객 목록에서 연락처로 찾아 주세요."
        : "일부만 보일 수 있습니다. 고객 목록에서도 연락처로 찾아봐 주세요.";
  const editHref =
    saved.target === "customer"
      ? `/customers/${saved.record.customerId}/edit`
      : `/properties/${saved.record.propertyId}/edit`;
  return (
    <div className="flex flex-col gap-5">
      <div role="status" className="flex flex-col gap-1">
        <p className="break-words font-semibold text-ink">{record.name}</p>
        {saved.target === "customer" && saved.record.phone ? <p>{saved.record.phone}</p> : null}
        <p>
          {saved.target === "customer"
            ? "고객으로 저장했습니다."
            : saved.record.unclassified
              ? "미분류 매물로 임시저장했습니다. 카테고리를 지정해야 활성으로 바꿀 수 있습니다."
              : "매물을 임시저장했습니다."}
        </p>
      </div>
      {saved.target === "customer" && saved.record.otherManagerOverlap ? (
        <FormNotice>
          저장한 고객이 다른 담당자의 기록과 겹칩니다. 이어서 쓰기 전에 대표에게 확인해 주세요.
        </FormNotice>
      ) : null}
      {samePhone.length > 0 ? (
        <section
          aria-label="같은 연락처의 기존 고객"
          className="flex flex-col gap-3 rounded-card-flat bg-surface px-5 py-4"
        >
          <p className="font-semibold text-ink">같은 연락처의 기존 고객이 있습니다</p>
          <p className="text-caption">자동으로 합치지 않았습니다. 같은 고객인지 확인해 주세요.</p>
          <ul className="flex flex-col gap-2">
            {samePhone.map((customer) => (
              <li key={customer.customerId} className="flex flex-wrap items-center gap-2">
                <strong className="min-w-0 break-words">{customer.name}</strong>
                <Link
                  href={`/customers/${customer.customerId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${customer.name} 기존 고객 보기 (새 탭)`}
                  className={`text-caption ${LINK_CLASS}`}
                >
                  기존 고객 보기
                </Link>
              </li>
            ))}
          </ul>
          {hasMoreNotice ? <p className="text-caption">{hasMoreNotice}</p> : null}
        </section>
      ) : null}
      <Link href={editHref} onClick={onNavigate} className={`w-fit ${LINK_CLASS}`}>
        {saved.target === "property" && saved.record.unclassified
          ? "카테고리와 나머지 정보 입력하기"
          : "나머지 정보 입력하기"}
      </Link>
    </div>
  );
}
