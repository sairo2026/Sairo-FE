"use client";

import { useState } from "react";
import { useCustomerDetail } from "@/features/customer/hooks/customer-queries";
import { describeCustomerError } from "@/features/customer/model/messages";
import { ApiError } from "@/shared/api/client";
import { Button } from "@/shared/components/ui/button";
import { CallLink } from "@/shared/components/ui/call-link";
import { useOfficeAccess } from "@/shared/session/office-access-context";

/** 서버가 이 고객을 더 볼 수 없다고 답한 경우다. 연결이 끊긴 것과 달리 전에 받은 번호도 보이면 안 된다. */
function isAccessLost(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

/**
 * 매물 상세의 소유자·점유자 연락처. 매물 응답에는 번호가 없으므로 직원이 누를 때만 고객 상세를 읽는다.
 * 고객 상세를 볼 수 있는 대표와 중개사에게만 보인다.
 */
export function RelatedCustomerContact({ customerId, name }: { customerId: number; name: string }) {
  const { role } = useOfficeAccess();
  const [isOpen, setIsOpen] = useState(false);
  const query = useCustomerDetail(isOpen ? customerId : 0);
  if (role !== "OWNER" && role !== "AGENT") return null;
  if (query.data && !isAccessLost(query.error)) {
    const phones = [query.data.phone, query.data.secondaryPhone].filter((phone) => phone?.trim());
    if (phones.length === 0) {
      return <span className="text-caption text-ink-2">등록된 연락처가 없습니다.</span>;
    }
    return phones.map((phone) => (
      <span key={phone} className="flex flex-wrap items-center gap-2 text-caption">
        {phone}
        <CallLink phone={phone} name={name} />
      </span>
    ));
  }
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`${name}님 연락처 보기`}
        isLoading={isOpen && query.isFetching}
        onClick={() => {
          if (query.isError) void query.refetch();
          else setIsOpen(true);
        }}
      >
        연락처 보기
      </Button>
      {query.isError ? (
        <span role="alert" className="text-caption text-danger">
          {describeCustomerError(query.error, "연락처를 불러오지 못했습니다.")}
        </span>
      ) : null}
    </>
  );
}
