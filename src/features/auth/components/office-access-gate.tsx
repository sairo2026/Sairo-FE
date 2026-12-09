"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { OfficeLayout } from "@/shared/layouts/layouts";
import { ReconnectingScreen } from "@/shared/components/feedback/reconnecting-screen";
import { isReconnecting, useAuthContext } from "../hooks/use-auth-context";
import { describeGrace } from "../model/access-notice";
import { decideAccess, isOfficeRole } from "../model/access-policy";
import { getOfficeMenu, resolveActiveMenu } from "../model/role-menu";
import { LinkTabs } from "@/shared/components/ui/link-tabs";
import { OfficeHeaderActions } from "./office-header-actions";
import { OfficeAccessProvider, useOfficeAccess } from "@/shared/session/office-access-context";

/** 접근 상태 판정 결과대로 화면을 보여주거나 안내 화면으로 보낸다. */
export function OfficeAccessGate({
  children,
  revalidateOnNavigate = false,
}: {
  children: ReactNode;
  revalidateOnNavigate?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const query = useAuthContext();
  const { refetch } = query;
  const [routeAccess, setRouteAccess] = useState({ pathname, staleDataUpdatedAt: 0 });

  // 공유 셸에서는 이동해도 권한 쿼리가 다시 마운트되지 않는다.
  if (revalidateOnNavigate && pathname !== routeAccess.pathname) {
    setRouteAccess({ pathname, staleDataUpdatedAt: query.isStale ? query.dataUpdatedAt : 0 });
  }
  const checkingRouteAccess =
    revalidateOnNavigate &&
    routeAccess.staleDataUpdatedAt > 0 &&
    query.dataUpdatedAt <= routeAccess.staleDataUpdatedAt &&
    !query.isError;

  useEffect(() => {
    if (checkingRouteAccess) void refetch({ cancelRefetch: false });
  }, [checkingRouteAccess, pathname, refetch]);

  const isUnauthenticated = query.error instanceof ApiError && query.error.status === 401;
  const decision =
    checkingRouteAccess || query.isPending || (query.isError && !isUnauthenticated)
      ? null
      : decideAccess(isUnauthenticated ? null : (query.data ?? null), pathname);
  const redirectTarget = decision?.kind === "redirect" ? decision.to : null;

  useEffect(() => {
    if (redirectTarget !== null) router.replace(redirectTarget);
  }, [redirectTarget, router]);

  if (isReconnecting(query)) return <ReconnectingScreen onRetry={() => void query.refetch()} />;
  if (checkingRouteAccess || query.isPending) {
    return <PageSkeleton label="접근 상태를 확인하는 중입니다." />;
  }
  if (query.isError && !isUnauthenticated) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(query.error)}
        traceId={query.error instanceof ApiError ? query.error.traceId : undefined}
        retryAfterSeconds={
          query.error instanceof ApiError ? query.error.retryAfterSeconds : undefined
        }
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (decision === null || decision.kind === "redirect") {
    return <PageSkeleton label="이동하는 중입니다." />;
  }
  if (decision.kind === "forbidden") return <ErrorScreen kind="forbidden" />;
  if (!query.data) return <PageSkeleton label="접근 상태를 확인하는 중입니다." />;

  const role = isOfficeRole(query.data.role) ? query.data.role : null;
  return (
    <OfficeAccessProvider value={{ context: query.data, role, isReadOnly: decision.isReadOnly }}>
      {children}
    </OfficeAccessProvider>
  );
}

/** 접근 판정 뒤 역할별 메뉴를 가진 사무소 화면 틀을 씌운다. */
export function OfficeAccessShell({
  children,
  activeKey,
  revalidateOnNavigate,
}: {
  children: ReactNode;
  activeKey?: string;
  revalidateOnNavigate?: boolean;
}) {
  return (
    <OfficeAccessGate revalidateOnNavigate={revalidateOnNavigate}>
      <OfficeShellFrame activeKey={activeKey}>{children}</OfficeShellFrame>
    </OfficeAccessGate>
  );
}

/**
 * 접근 상태와 관계없이 열리는 안내 화면용 틀이다.
 * 사무소 업무 화면을 열 수 있는 사용자는 역할별 메뉴가 있는 틀을, 인증 전·심사 중처럼 열 수 없는 사용자는
 * 갈 수 없는 메뉴를 보여 주지 않도록 메뉴 없는 단순 본문 틀을 본다.
 */
export function OfficeAccessOptionalShell({
  children,
  activeKey,
}: {
  children: ReactNode;
  activeKey?: string;
}) {
  return (
    <OfficeAccessGate>
      <OptionalShellFrame activeKey={activeKey}>{children}</OptionalShellFrame>
    </OfficeAccessGate>
  );
}

function OptionalShellFrame({ children, activeKey }: { children: ReactNode; activeKey?: string }) {
  const { context, role } = useOfficeAccess();
  const hasWorkspace = role !== null && decideAccess(context, "/home").kind === "allow";
  if (hasWorkspace) return <OfficeShellFrame activeKey={activeKey}>{children}</OfficeShellFrame>;
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10">{children}</main>
  );
}

function OfficeShellFrame({ children, activeKey }: { children: ReactNode; activeKey?: string }) {
  const { context, role, isReadOnly } = useOfficeAccess();
  const pathname = usePathname();
  const menu = role
    ? getOfficeMenu(role, (href) => decideAccess(context, href).kind === "allow")
    : undefined;
  const active = resolveActiveMenu(pathname, activeKey);
  const activeSection = menu?.find((item) => item.key === active?.sectionKey);
  const tabs = activeSection?.tabs ?? [];
  const officeName = context.officeName ?? undefined;
  const grace = describeGrace(context);
  // 대표의 결제 화면은 읽기 전용 판정에서 빠지지만 업무 화면이 막힌 이유는 알려야 한다.
  const isOverdue = context.accessCondition === "PAYMENT_OVERDUE";
  const banner =
    isReadOnly || isOverdue
      ? "결제가 지연되어 읽기만 가능합니다. 대표가 결제를 마치면 다시 저장할 수 있습니다."
      : grace;
  return (
    <OfficeLayout
      activeKey={active?.sectionKey ?? activeKey}
      officeName={officeName}
      headerActions={<OfficeHeaderActions />}
      navItems={menu}
      tone={activeKey === "home" ? "board" : "white"}
    >
      {banner ? (
        <p
          role="status"
          className="mb-6 rounded-control bg-primary-soft px-4 py-3 text-caption text-ink-2"
        >
          {banner}
        </p>
      ) : null}
      {activeSection && tabs.length > 0 ? (
        <div className="mb-8">
          <LinkTabs
            label={`${activeSection.label} 탭`}
            items={tabs}
            activeKey={active?.tabKey ?? null}
          />
        </div>
      ) : null}
      {children}
    </OfficeLayout>
  );
}
