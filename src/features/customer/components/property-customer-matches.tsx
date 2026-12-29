"use client";

import Link from "next/link";
import { Button } from "@/shared/components/ui/button";
import { Badge } from "@/shared/components/ui/badge";
import { CallLink } from "@/shared/components/ui/call-link";
import { useWorkFeature } from "@/shared/session/work-features";
import type { PropertySearchResult } from "../api/matching.api";
import { usePropertyPeople } from "../hooks/customer-activity-queries";
import { CUSTOMER_ROLE_LABEL, CUSTOMER_ROLE_TONE, isCustomerRole } from "../model/labels";
import { describeCustomerError } from "../model/messages";

const QUERY_MIN = 2;
const QUERY_MAX = 50;

function toRows(result: PropertySearchResult, role: string, shownIds: ReadonlySet<number>) {
  return result.properties.flatMap((property) =>
    property.people
      .filter((person) => role === "" || person.role === role)
      .filter((person) => !shownIds.has(person.customerId))
      .map((person) => ({ property, person })),
  );
}

/**
 * 검색어를 매물명·주소로도 찾아 지금 소유하거나 사는 고객을 목록 위에 보인다.
 * 이 검색이 없는 서버이거나 찾은 고객이 없으면 아무것도 보이지 않아 목록은 그대로다.
 */
export function PropertyCustomerMatches({
  keyword,
  role,
  shownIds,
}: {
  keyword: string;
  /** 목록에서 고른 역할. 빈 문자열이면 전체다. */
  role: string;
  /** 아래 목록에 이미 나온 고객은 되풀이하지 않는다. */
  shownIds: ReadonlySet<number>;
}) {
  const { status } = useWorkFeature("propertyFieldSearch");
  const text = keyword.trim();
  const isSearchable =
    status === "on" &&
    [...text.replace(/\s/gu, "")].length >= QUERY_MIN &&
    [...text].length <= QUERY_MAX &&
    (role === "" || role === "OWNER" || role === "OCCUPANT");
  const query = usePropertyPeople(text, isSearchable);
  if (!isSearchable) return null;
  if (query.isError) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-card-flat bg-surface p-4">
        <p role="status" className="text-caption text-ink-2">
          {describeCustomerError(query.error, "매물명과 주소로는 고객을 찾지 못했습니다.")}
        </p>
        <RetryButton isLoading={query.isFetching} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (!query.data) return null;
  const rows = toRows(query.data, role, shownIds);
  const { incomplete, moreProperties } = query.data;
  if (rows.length === 0 && !incomplete && !moreProperties) return null;
  return (
    <section
      aria-labelledby="property-customer-matches"
      className="flex flex-col gap-3 rounded-card-flat bg-surface p-4"
    >
      <h2 id="property-customer-matches" className="text-body font-semibold text-ink">
        매물명·주소로 찾은 고객
      </h2>
      {rows.length > 0 ? (
        <ul className="flex flex-col divide-y divide-line">
          {rows.map(({ property, person }) => (
            <li
              key={`${property.propertyId}-${person.customerId}-${person.role}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 text-body text-ink"
            >
              {isCustomerRole(person.role) ? (
                <Badge tone={CUSTOMER_ROLE_TONE[person.role]}>
                  {CUSTOMER_ROLE_LABEL[person.role]}
                </Badge>
              ) : null}
              <Link
                href={`/customers/${person.customerId}`}
                className="min-w-0 break-words font-semibold text-primary hover:underline"
              >
                {person.name}
              </Link>
              {person.phone ? (
                <span className="flex flex-wrap items-center gap-2">
                  {person.phone}
                  <CallLink phone={person.phone} name={person.name} />
                </span>
              ) : null}
              <span className="min-w-0 basis-full break-words text-caption text-ink-2">
                {[property.name, property.address, property.addressDetail]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {incomplete ? (
        <div className="flex flex-wrap items-center gap-3">
          <p role="status" className="text-caption text-ink-2">
            시간 안에 다 찾지 못해 일부만 보여 줍니다.
          </p>
          <RetryButton isLoading={query.isFetching} onRetry={() => void query.refetch()} />
        </div>
      ) : null}
      {moreProperties ? (
        <p className="text-caption text-ink-2">
          {rows.length === 0 ? "지금까지 찾은 매물에는 더 보여 줄 고객이 없지만, " : ""}
          맞는 매물이 더 있습니다. 동·호까지 입력하면 더 정확하게 찾을 수 있습니다.
        </p>
      ) : null}
    </section>
  );
}

function RetryButton({ isLoading, onRetry }: { isLoading: boolean; onRetry: () => void }) {
  return (
    <Button variant="ghost" size="sm" isLoading={isLoading} onClick={onRetry}>
      다시 찾기
    </Button>
  );
}
