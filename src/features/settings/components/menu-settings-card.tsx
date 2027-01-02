"use client";

import { decideAccess } from "@/features/auth/model/access-policy";
import {
  getOfficeMenu,
  hideNarrowedMenu,
  MENU_FIXED_KEYS,
  MENU_VIEW_KEY,
} from "@/features/auth/model/role-menu";
import { Card } from "@/shared/components/ui/card";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useRecordScope } from "@/shared/session/record-scope";
import { LayoutSettings } from "@/shared/view-preferences/layout-settings";
import { useItemLayout } from "@/shared/view-preferences/use-item-layout";

/** 왼쪽 메뉴의 보이기와 순서. 숨겨도 볼 수 있는 화면은 달라지지 않는다. */
export function MenuSettingsCard() {
  const { context, role, canImport } = useOfficeAccess();
  const { isReady, layout, version, save, reset } = useItemLayout(MENU_VIEW_KEY);
  const { isNarrowed } = useRecordScope();
  if (!isReady || role === null) return null;
  const menu = getOfficeMenu(
    role,
    (href) => decideAccess(context, href, canImport).kind === "allow",
    canImport,
  );
  return (
    <Card title="메뉴 정리">
      <div className="flex flex-col gap-4">
        <p className="text-caption text-ink-2">
          PC 화면의 왼쪽 메뉴에서 자주 쓰지 않는 메뉴를 숨기고 순서를 바꿀 수 있습니다. 휴대전화의
          아래 탭과 더보기는 그대로입니다. 숨긴 메뉴의 화면도 주소나 다른 화면의 링크로 열 수
          있습니다.
        </p>
        <LayoutSettings
          buttonLabel="메뉴 설정"
          title="메뉴 설정"
          items={isNarrowed ? hideNarrowedMenu(menu) : menu}
          fixedKeys={MENU_FIXED_KEYS}
          layout={layout}
          version={version}
          onSave={save}
          onReset={reset}
        />
      </div>
    </Card>
  );
}
