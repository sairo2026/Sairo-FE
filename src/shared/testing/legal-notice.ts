import { screen, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/** 시험에서 고지 상자의 확인 체크박스를 찾는다. 같은 라벨이 둘 이상이면 범위(scope)를 좁혀 부른다. */
export function legalNoticeCheckbox(label = "위 내용을 확인했습니다.", scope?: HTMLElement) {
  const root = scope ? within(scope) : screen;
  return root.getByRole("checkbox", { name: label });
}

/** 법적 고지 확인 체크박스를 눌러 확인한 상태로 만든다. */
export async function confirmLegalNotice(
  user: UserEvent,
  label = "위 내용을 확인했습니다.",
  scope?: HTMLElement,
) {
  await user.click(legalNoticeCheckbox(label, scope));
}
