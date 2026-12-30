import type { OfficeRole } from "./office-access-context";

/** 대표가 준 가져오기 권한을 서버에서 확인해야 하는 직원. 대표는 확인 없이 쓴다. */
export function isImportStaff(role: string | null | undefined): role is "AGENT" | "DEPUTY" {
  return role === "AGENT" || role === "DEPUTY";
}

/** 가져오기 화면을 쓸 수 있는지. 직원은 서버가 허용으로 답한 때만 쓸 수 있다. */
export function canUseImport(
  role: OfficeRole | null | undefined,
  canImport: boolean | undefined,
): boolean {
  return role === "OWNER" || (isImportStaff(role) && canImport === true);
}
