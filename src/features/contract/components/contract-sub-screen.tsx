"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { ContractDetailResponse } from "@/lib/api/contracts/contract.schema";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { PageHeader } from "@/shared/components/ui/page-header";
import { TAB_ROW_CLASS } from "@/shared/components/ui/link-tabs";
import { cn } from "@/shared/lib/cn";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import type { ContractDetail } from "../api/contract.api";
import { useContract, useContractProperty } from "../hooks/contract-queries";
import { CONTRACT_STATUS_LABEL, DEAL_TYPE_LABEL, labelOf } from "../model/labels";

export type SubKey = "documents" | "fees" | "payments" | "followups";

const SUB_ITEMS: Array<{ key: SubKey; label: string }> = [
  { key: "documents", label: "서류" },
  { key: "fees", label: "중개보수·수납" },
  { key: "payments", label: "계약 대금" },
  { key: "followups", label: "후속 업무" },
];

export function ContractSubNav({
  contractId,
  active,
  openFollowupTaskCount = 0,
}: {
  contractId: number;
  active?: SubKey;
  openFollowupTaskCount?: number;
}) {
  // 디자인시스템 계약 상세 개선안: 16px 밑줄 탭(위 8 · 아래 12 여백, 탭 사이 24), 후속 업무에는 빨간 숫자 배지.
  const tabClass =
    "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 pt-2 pb-3 text-body font-semibold";
  const navRef = useRef<HTMLElement>(null);
  const [hasMoreRight, setHasMoreRight] = useState(false);
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const update = () => setHasMoreRight(nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 1);
    update();
    nav.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(nav);
    return () => {
      nav.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, []);
  return (
    <div className="relative">
      {/*
        640px 미만에서는 탭 사이를 8로 줄여 후속 업무 배지까지 한 화면(390 기준)에 담고,
        그래도 넘치면 오른쪽 끝을 흐리게 해 가로로 밀 수 있음을 알린다.
      */}
      <nav ref={navRef} aria-label="계약 하위 메뉴" className={cn(TAB_ROW_CLASS, "max-sm:gap-2")}>
        <Link
          href={`/contracts/${contractId}`}
          aria-current={active === undefined ? "page" : undefined}
          className={cn(
            tabClass,
            active === undefined
              ? "border-primary text-primary"
              : "border-transparent text-ink-2 clickable-link",
          )}
        >
          계약 상세
        </Link>
        {SUB_ITEMS.map((item) => (
          <Link
            key={item.key}
            href={`/contracts/${contractId}/${item.key}`}
            aria-current={active === item.key ? "page" : undefined}
            className={cn(
              tabClass,
              active === item.key
                ? "border-primary text-primary"
                : "border-transparent text-ink-2 clickable-link",
            )}
          >
            {item.label}
            {item.key === "followups" && openFollowupTaskCount > 0 ? (
              <span
                aria-label={`제출하지 않은 후속업무 ${openFollowupTaskCount}건`}
                className="inline-flex h-5 min-w-5 items-center justify-center rounded-[10px] bg-status-danger-text px-[7px] text-caption font-semibold text-white"
              >
                {openFollowupTaskCount}
              </span>
            ) : null}
          </Link>
        ))}
      </nav>
      {hasMoreRight ? (
        <span
          aria-hidden="true"
          data-testid="contract-sub-nav-more"
          className="pointer-events-none absolute top-0 right-0 bottom-px w-12 bg-gradient-to-l from-white via-white/85 to-transparent"
        />
      ) : null}
    </div>
  );
}

function SubBody({
  detail,
  title,
  description,
  active,
  children,
}: {
  detail: ContractDetailResponse;
  title: string;
  description: string;
  active: SubKey;
  children: ReactNode;
}) {
  const property = useContractProperty(detail.propertyId);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        breadcrumb={[
          { label: "계약 관리", href: "/contracts" },
          { label: "계약 상세", href: `/contracts/${detail.contractId}` },
          { label: title },
        ]}
        title={title}
        description={`${property.data?.name ?? `계약 ${detail.contractId}`} · ${labelOf(DEAL_TYPE_LABEL, detail.dealType)} · ${labelOf(CONTRACT_STATUS_LABEL, detail.contractStatus)}. ${description}`}
      />
      <ContractSubNav
        contractId={detail.contractId}
        active={active}
        openFollowupTaskCount={detail.openFollowupTaskCount}
      />
      {children}
    </div>
  );
}

export function ContractSubScreen({
  contractId,
  title,
  description,
  active,
  children,
}: {
  contractId: number;
  title: string;
  description: string;
  active: SubKey;
  children: (detail: ContractDetail) => ReactNode;
}) {
  const { role } = useOfficeAccess();
  const query = useContract(contractId, role !== "DEPUTY");
  if (role === "DEPUTY") return <ErrorScreen kind="forbidden" />;
  return (
    <QueryGate query={query} loadingLabel="계약 정보를 불러오는 중입니다.">
      {(detail) => (
        <SubBody detail={detail} title={title} description={description} active={active}>
          {children(detail)}
        </SubBody>
      )}
    </QueryGate>
  );
}
