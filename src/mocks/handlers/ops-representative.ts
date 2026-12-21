import { getMockOperator } from "./ops-session";

/**
 * 모의 서버의 대표 단독 결정 규칙. 서버(BE)와 같이 결정자가 상대 당사자(제안자·작성자·검토자)와 다르면 그대로 허용하고,
 * 같으면 결정자가 대표 권한을 가졌을 때만 허용한다. 재인증 검사는 각 처리에서 따로 한다.
 */
export function isMockRepresentative(): boolean {
  return getMockOperator()?.roles.includes("REPRESENTATIVE") ?? false;
}

export function mockDecisionAllowed(counterparty: number | null | undefined): boolean {
  const actor = getMockOperator()?.operatorId;
  if (counterparty === null || counterparty === undefined || counterparty !== actor) return true;
  return isMockRepresentative();
}
