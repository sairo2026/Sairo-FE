"use client";

import { useQuery } from "@tanstack/react-query";
import { canUseImport, isImportStaff } from "@/shared/session/import-access";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { fetchStaffActivationSupport } from "../api/import-permission";

/**
 * 가져온 매물의 활성 등록을 보여 줄지. 대표는 서버에 묻지 않고 지금처럼 쓴다.
 * 직원에게 열린 서버인지는 일괄 작업 조회가 200인지로만 안다. 없는 서버(404)이거나 거절·오류로 확인하지 못하면 숨긴다.
 */
export function useCanActivateImported(enabled: boolean): boolean {
  const { role, canImport, context } = useOfficeAccess();
  const asks = enabled && isImportStaff(role) && canUseImport(role, canImport);
  const support = useQuery({
    queryKey: [
      "import-activation-support",
      context.officeId,
      role,
      readTabPrincipalEpoch("member"),
    ],
    queryFn: ({ signal }) => fetchStaffActivationSupport(signal),
    enabled: asks,
    retry: false,
    gcTime: 0,
    // 등록하던 결과가 뒤늦은 재확인 실패로 사라지지 않도록, 화면에 들어올 때만 확인한다.
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  return enabled && (role === "OWNER" || (asks && support.isSuccess));
}
