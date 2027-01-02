"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  fetchImportPermission,
  isImportForbidden,
  subscribeImportForbidden,
} from "@/features/migration/api/import-permission";
import { QuickSaveLauncher } from "@/features/quick-records/components/quick-save-launcher";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ApiError } from "@/shared/api/client";
import { isTemporaryFailure, toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import { OfficeLayout } from "@/shared/layouts/layouts";
import { ReconnectingScreen } from "@/shared/components/feedback/reconnecting-screen";
import { fetchMe } from "../api/account.api";
import { isReconnecting, useAuthContext } from "../hooks/use-auth-context";
import { describeGrace, describeOverdueBanner } from "../model/access-notice";
import { landingPathFor } from "../model/landing";
import { consumeReturnPath } from "../model/return-path";
import {
  notificationOpenPath,
  takePendingNotification,
} from "@/features/home/model/pending-notification";
import { decideAccess, isOfficeRole, isStaffImportPath } from "../model/access-policy";
import { getMobileMenu } from "../model/mobile-menu";
import {
  getOfficeMenu,
  hideNarrowedMenu,
  MENU_FIXED_KEYS,
  MENU_VIEW_KEY,
  resolveActiveMenu,
} from "../model/role-menu";
import { visibleItems } from "@/shared/view-preferences/item-layout";
import { useItemLayout } from "@/shared/view-preferences/use-item-layout";
import { LinkTabs } from "@/shared/components/ui/link-tabs";
import { RoleChangeNoticeHost } from "@/shared/legal-notices/role-change-notice-dialog";
import { OfficeHeaderActions } from "./office-header-actions";
import { isImportStaff } from "@/shared/session/import-access";
import { OfficeAccessProvider, useOfficeAccess } from "@/shared/session/office-access-context";
import { useRecordScope } from "@/shared/session/record-scope";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";

/**
 * 가져오기 화면을 쓰는 동안 권한이 없다는 답(403)을 받으면 화면을 멈추고 지금 권한을 다시 읽는다.
 * 돌려주는 값이 true인 동안은 실행, 다시 처리, 결과 파일 받기를 누를 수 없어야 한다.
 */
function useImportForbiddenCheck(enabled: boolean): boolean {
  const client = useQueryClient();
  const [isChecking, setIsChecking] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let isRunning = false;
    async function check() {
      if (isRunning) return;
      isRunning = true;
      setIsChecking(true);
      await client.refetchQueries({ queryKey: ["import-permission", "me"], type: "active" });
      isRunning = false;
      setIsChecking(false);
    }
    const unsubscribes = [
      subscribeImportForbidden(() => void check()),
      client.getMutationCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "error") return;
        if (isImportForbidden(event.action.error)) void check();
      }),
      client.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "error") return;
        if (event.query.queryKey[0] !== "migration") return;
        if (isImportForbidden(event.action.error)) void check();
      }),
    ];
    return () => {
      for (const unsubscribe of unsubscribes) unsubscribe();
    };
  }, [client, enabled]);
  return enabled && isChecking;
}

/** 접근 상태 판정 결과대로 화면을 보여주거나 안내 화면으로 보낸다. */
export function OfficeAccessGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const query = useAuthContext();

  const isUnauthenticated = query.error instanceof ApiError && query.error.status === 401;
  // 이미 확인한 접근 상태가 있으면 재확인이 일시적으로 실패해도 화면(작성 중인 입력 포함)을 바꾸지 않는다.
  // 권한 회수(401/403)처럼 판정이 달라질 수 있는 오류는 그대로 막는다.
  const keepsLastState =
    query.isError && query.data !== undefined && isTemporaryFailure(query.error);
  const blocksOnError = query.isError && !isUnauthenticated && !keepsLastState;
  // 미배포 서버·오류·권한 회수 시 내보내기 권한으로 가져오기를 열지 않는다.
  const officeId = query.data?.officeId;
  const staff =
    (query.isSuccess || keepsLastState) &&
    isImportStaff(query.data?.role) &&
    !!officeId &&
    !query.data.reconsentRequired &&
    (query.data.accessCondition === "ACTIVE" || query.data.accessCondition === "PAYMENT_OVERDUE");
  const importPage = isStaffImportPath(pathname);
  const epoch = readTabPrincipalEpoch("member");
  const permission = useQuery({
    queryKey: ["import-permission", "me", officeId, epoch, importPage],
    queryFn: ({ signal }) => fetchImportPermission("me", signal),
    enabled: staff,
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: (current) => (importPage && current.state.data?.allowed ? 30_000 : false),
  });
  const retained =
    staff &&
    importPage &&
    permission.isFetchedAfterMount &&
    permission.data?.allowed === true &&
    permission.isError &&
    isTemporaryFailure(permission.error);
  const canImport =
    retained ||
    (staff && permission.isFetchedAfterMount && permission.isSuccess && permission.data.allowed);
  const isRechecking = useImportForbiddenCheck(staff && importPage);
  const isUnconfirmed = retained || (staff && importPage && keepsLastState);
  const pauseImport = isUnconfirmed || isRechecking;
  // 쓰던 중에 권한이 없어졌는지. 처음부터 권한이 없던 사람과 안내를 나눈다.
  const grantKey = `${officeId}:${epoch}`;
  const [grantedKey, setGrantedKey] = useState<string>();
  if (canImport && importPage && grantedKey !== grantKey) setGrantedKey(grantKey);
  const lostImport = staff && importPage && !canImport && grantedKey === grantKey;
  const decision =
    query.isPending || blocksOnError
      ? null
      : decideAccess(isUnauthenticated ? null : (query.data ?? null), pathname, canImport);
  const redirectTarget = decision?.kind === "redirect" ? decision.to : null;

  useEffect(() => {
    if (redirectTarget !== null) router.replace(redirectTarget);
  }, [redirectTarget, router]);

  // 세션이 끝나 다시 로그인한 직후라면, 로그인 뒤 처음 열린 화면(기본 이동 화면)에서 한 번만 보던 화면으로 돌아간다.
  // 접근 판정이 정상 진입(allow)일 때만 쓰고, 그 밖에는 저장된 경로를 버린다. 확인한 접근 상태가 없는 동안은 건드리지 않는다.
  const accessData = query.data;
  const isAllowed = decision?.kind === "allow";
  const hasJudgedReturn = useRef(false);
  const isMounted = useRef(false);
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);
  useEffect(() => {
    if (hasJudgedReturn.current || !accessData || decision === null) return;
    hasJudgedReturn.current = true;
    const saved = consumeReturnPath();
    // 로그인하지 않고 누른 휴대전화 알림이 있으면 그 알림을 먼저 연다.
    if (isAllowed) {
      const pending = takePendingNotification();
      const isFirstScreen = pathname === landingPathFor(accessData) || pathname === "/office/start";
      if (pending !== null && isFirstScreen) {
        router.replace(notificationOpenPath(pending));
        return;
      }
    }
    if (
      saved === null ||
      !isAllowed ||
      saved.path === pathname ||
      pathname !== landingPathFor(accessData) ||
      decideAccess(accessData, saved.path).kind !== "allow"
    ) {
      return;
    }
    // 세션이 끝난 계정과 지금 로그인한 계정이 같을 때만 돌아간다. 확인하지 못하면 기본 화면에 머문다.
    const landing = pathname;
    const officeId = accessData.officeId ?? null;
    // 확인하는 사이 로그아웃·다른 탭의 로그인으로 세션이 바뀌었다면 늦게 온 응답으로 이동하지 않는다.
    const epoch = readTabPrincipalEpoch("member");
    (accessData.userId === undefined ? fetchMe() : Promise.resolve({ userId: accessData.userId }))
      .then((me) => {
        if (!isMounted.current || pathnameRef.current !== landing) return;
        if (readTabPrincipalEpoch("member") !== epoch) return;
        if (me.userId !== saved.principal.userId || officeId !== saved.principal.officeId) return;
        router.replace(saved.path);
      })
      .catch(() => {
        // 내 정보를 읽지 못하면 같은 계정인지 알 수 없으므로 복귀하지 않는다.
      });
  }, [accessData, decision, isAllowed, pathname, router]);

  if (isReconnecting(query)) return <ReconnectingScreen onRetry={() => void query.refetch()} />;
  if (query.isPending) return <PageSkeleton label="접근 상태를 확인하는 중입니다." />;
  if (blocksOnError) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(query.error)}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (decision === null || decision.kind === "redirect") {
    return <PageSkeleton label="이동하는 중입니다." />;
  }
  if (staff && importPage && permission.isPending)
    return <PageSkeleton label="가져오기 권한을 확인하는 중입니다." />;
  if (
    !retained &&
    staff &&
    importPage &&
    permission.isError &&
    isTemporaryFailure(permission.error)
  ) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(permission.error)}
        error={permission.error}
        onRetry={() => void permission.refetch()}
      />
    );
  }
  if (decision.kind === "forbidden") {
    return (
      <ErrorScreen
        kind="forbidden"
        description={
          lostImport
            ? "가져오기 권한이 없어져 실행, 다시 처리, 결과 파일 받기를 멈췄습니다. 이미 시작한 가져오기의 결과와 권한은 사무소 대표에게 확인해 주세요."
            : undefined
        }
      />
    );
  }
  if (!query.data) return <PageSkeleton label="접근 상태를 확인하는 중입니다." />;

  const role = isOfficeRole(query.data.role) ? query.data.role : null;
  return (
    <OfficeAccessProvider
      value={{
        context: query.data,
        role,
        canImport,
        isReadOnly: decision.isReadOnly || pauseImport,
      }}
    >
      {isRechecking && !isUnconfirmed ? (
        <p role="status" className="text-body text-ink-2">
          가져오기 권한을 다시 확인하고 있습니다. 확인될 때까지 실행과 파일 받기를 멈춥니다.
        </p>
      ) : null}
      {isUnconfirmed ? (
        <div className="flex flex-wrap items-center gap-3">
          <FormAlert>
            가져오기 권한을 확인하지 못했습니다. 입력한 내용은 이 창에 남아 있습니다.
          </FormAlert>
          <Button
            size="sm"
            variant="outlined"
            onClick={() => {
              void query.refetch();
              void permission.refetch();
            }}
          >
            다시 확인
          </Button>
        </div>
      ) : null}
      {staff && importPage ? (
        <div hidden={pauseImport} inert={pauseImport}>
          {children}
        </div>
      ) : (
        children
      )}
    </OfficeAccessProvider>
  );
}

/** 접근 판정 뒤 역할별 메뉴를 가진 사무소 화면 틀을 씌운다. */
export function OfficeAccessShell({
  children,
  activeKey,
}: {
  children: ReactNode;
  activeKey?: string;
}) {
  return (
    <OfficeAccessGate>
      <OfficeShellFrame activeKey={activeKey}>{children}</OfficeShellFrame>
      {/* ⑥ 기존 이용자 변경 고지. 서버 상태가 대상일 때만 열리고, 확인하지 못하면 화면을 막지 않는다. */}
      <RoleChangeNoticeHost />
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
  const { context, role, isReadOnly, canImport } = useOfficeAccess();
  const pathname = usePathname();
  const canOpen = (href: string) => decideAccess(context, href, canImport).kind === "allow";
  const { isNarrowed } = useRecordScope();
  const roleMenu = role ? getOfficeMenu(role, canOpen, canImport) : undefined;
  const menu = roleMenu && isNarrowed ? hideNarrowedMenu(roleMenu) : roleMenu;
  const { layout } = useItemLayout(MENU_VIEW_KEY);
  const active = resolveActiveMenu(pathname, activeKey);
  const mobileMenu =
    role && menu ? getMobileMenu(role, menu, pathname, active, canOpen) : undefined;
  // 숨긴 메뉴의 화면을 주소로 열어도 그 안의 탭은 그대로 보이도록 전체 메뉴에서 찾는다.
  const activeSection = menu?.find((item) => item.key === active?.sectionKey);
  const tabs = activeSection?.tabs ?? [];
  const officeName = context.officeName ?? undefined;
  const grace = describeGrace(context);
  // 대표의 결제 화면은 읽기 전용 판정에서 빠지지만 업무 화면이 막힌 이유는 알려야 한다.
  const isOverdue = context.accessCondition === "PAYMENT_OVERDUE";
  const banner = isReadOnly || isOverdue ? describeOverdueBanner(context) : grace;
  return (
    <OfficeLayout
      activeKey={active?.sectionKey ?? activeKey}
      officeName={officeName}
      headerActions={
        <>
          <QuickSaveLauncher />
          <OfficeHeaderActions />
        </>
      }
      navItems={menu && visibleItems(menu, layout, MENU_FIXED_KEYS)}
      mobileNav={
        mobileMenu && {
          ...mobileMenu,
          // 이용이 제한된 대표는 구독·결제나 인증 상태부터 확인해야 하므로 관리 메뉴를 펼쳐 둔다.
          opensManage: role === "OWNER" && context.accessCondition !== "ACTIVE",
        }
      }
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
