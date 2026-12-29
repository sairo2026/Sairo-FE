import { formatCount } from "@/shared/lib/format";

type UnitName = {
  name: string;
  addressDetail?: string | null;
  dong?: string | null;
  ho?: string | null;
};

/** 동과 호를 모두 읽은 매물만 "101동 1203호"로 쓰고, 그 밖에는 적어 둔 상세주소를 그대로 보여 준다. */
export function unitLabel(unit: UnitName): string {
  if (unit.dong && unit.ho) return `${unit.dong}동 ${unit.ho}호`;
  return unit.addressDetail?.trim() || (unit.ho ? `${unit.ho}호` : unit.name);
}

export function buildingCountText({
  propertyCount,
  countCapped,
}: {
  propertyCount: number;
  countCapped: boolean;
}): string {
  return `${formatCount(propertyCount)}건${countCapped ? " 이상" : ""}`;
}

/** 화면에서 고른 동. 빈 값은 전체이고 "-"는 상세주소에서 동을 읽을 수 없는 매물이다. */
export const ALL_DONGS = "";
export const UNKNOWN_DONG = "-";

/** 응답의 동을 화면에서 고르는 값으로 바꾼다. */
export function dongChoiceOf(dong: string | null | undefined): string {
  return dong || UNKNOWN_DONG;
}

/** 서버는 전체를 null로, 동을 알 수 없는 매물을 빈 문자열로 받는다. */
export function toDongParam(choice: string): string | null {
  if (choice === ALL_DONGS) return null;
  return choice === UNKNOWN_DONG ? "" : choice;
}
