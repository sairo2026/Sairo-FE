import type { OfficeRole } from "./access-policy";
import type { ActiveMenu, CanOpen, MenuItem } from "./role-menu";

export type MobileMenuItem = { key: string; label: string; href: string };

export type MobileMenu = {
  /** 하단에 늘 보이는 자주 쓰는 업무. */
  tabs: MobileMenuItem[];
  /** 더보기에 바로 보이는 업무. */
  work: MobileMenuItem[];
  /** 더보기에서 접어 두는 매출·사무소·데이터 관리. */
  manage: MobileMenuItem[];
  /** 지금 화면에 해당하는 항목의 키. */
  activeKey: string | null;
};

const TASKS: MobileMenuItem = { key: "tasks", label: "업무 목록", href: "/tasks" };

/** 하단 탭의 짧은 이름. 왼쪽 메뉴에 그 역할의 항목이 없으면 탭도 없다. */
const TAB_LABELS: ReadonlyArray<readonly [string, string]> = [
  ["home", "홈"],
  ["properties", "매물"],
  ["customers", "고객"],
  ["coordinations", "방문"],
];

/** 관리 메뉴 안에 있지만 현장에서도 바로 확인하는 탭. */
const WORK_TAB_KEYS = new Set(["work-status"]);
const MANAGE_SECTION_KEYS = new Set(["office", "data"]);

/**
 * 역할별 왼쪽 메뉴를 좁은 화면용으로 나눈다. 새 권한을 만들지 않으며, 여기서 접거나 뺀 화면도
 * 주소 접근 판정(access-policy)대로 계속 열린다.
 */
export function getMobileMenu(
  role: OfficeRole,
  menu: readonly MenuItem[],
  pathname: string,
  active: ActiveMenu | null,
  canOpen: CanOpen = () => true,
): MobileMenu {
  const tabs = TAB_LABELS.flatMap(([key, label]) => {
    const item = menu.find((candidate) => candidate.key === key);
    return item ? [{ key, label, href: item.href }] : [];
  });
  const work: MobileMenuItem[] = [];
  const manage: MobileMenuItem[] = [];

  // 매물·고객 메뉴가 없는 중개보조원은 업무 목록을 하단에서 바로 연다.
  if (canOpen(TASKS.href)) {
    if (role === "DEPUTY") tabs.splice(1, 0, { ...TASKS, label: "업무" });
    else work.push(TASKS);
  }

  for (const item of menu) {
    if (MANAGE_SECTION_KEYS.has(item.key)) {
      for (const tab of item.tabs ?? []) (WORK_TAB_KEYS.has(tab.key) ? work : manage).push(tab);
    } else if (!tabs.some((tab) => tab.key === item.key) && canOpen(item.href)) {
      work.push({ key: item.key, label: item.label, href: item.href });
    }
  }

  const isTasks = pathname === TASKS.href || pathname.startsWith(`${TASKS.href}/`);
  const keys = new Set([...tabs, ...work, ...manage].map((item) => item.key));
  const candidates = [isTasks ? TASKS.key : null, active?.tabKey, active?.sectionKey];
  return {
    tabs,
    work,
    manage,
    activeKey: candidates.find((key) => typeof key === "string" && keys.has(key)) ?? null,
  };
}
