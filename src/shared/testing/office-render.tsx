import { QueryClientProvider } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import type { AuthContextResponse } from "@/lib/api/contracts/common.schema";
import { createQueryClient } from "@/shared/api/query-client";
import { ToastProvider } from "@/shared/components/ui/toast";
import { OfficeAccessProvider } from "@/shared/session/office-access-context";
import type { OfficeRole } from "@/shared/session/office-access-context";

export function accessContext(partial: Partial<AuthContextResponse> = {}): AuthContextResponse {
  return {
    accessCondition: "PRE_VERIFICATION",
    officeId: null,
    role: null,
    pendingRegistrationId: null,
    pendingMembershipId: null,
    unresolvedRejection: null,
    graceUntil: null,
    returnPeriodEndsAt: null,
    restrictionReason: null,
    removalReason: null,
    reconsentRequired: false,
    ...partial,
  };
}

export type RenderOptions = {
  role?: OfficeRole | null;
  isReadOnly?: boolean;
  /** 서버가 확인해 준 직원의 가져오기 권한. */
  canImport?: boolean;
  context?: Partial<AuthContextResponse>;
  /** 기본 설정을 바꿔 시험할 때 쓴다(예: 변경 요청의 자동 재시도가 켜진 클라이언트). */
  queryClient?: QueryClient;
};

export function renderOffice(ui: ReactNode, options: RenderOptions = {}) {
  const queryClient = options.queryClient ?? createQueryClient();
  const role = options.role ?? null;
  const context = accessContext({
    ...(role ? { accessCondition: "ACTIVE" as const, officeId: 12, role } : {}),
    ...options.context,
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <OfficeAccessProvider
        value={{
          context,
          role,
          canImport: options.canImport,
          isReadOnly: options.isReadOnly ?? false,
        }}
      >
        <ToastProvider>{ui}</ToastProvider>
      </OfficeAccessProvider>
    </QueryClientProvider>,
  );
  return { queryClient, ...view };
}
