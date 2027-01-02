import { QueryClientProvider } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { useState } from "react";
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

/** 단추를 누르면 접근 상태를 다시 읽어 역할이나 사무소가 바뀐 것처럼 그린다. renderOffice 안에서 쓴다. */
export function OfficeAccessSwitch({
  before,
  after,
  children,
}: {
  before: { role: OfficeRole | null; officeId: number };
  after: { role: OfficeRole | null; officeId: number };
  children: ReactNode;
}) {
  const [access, setAccess] = useState(before);
  const context = accessContext({ accessCondition: "ACTIVE", ...access });
  return (
    <OfficeAccessProvider value={{ context, role: access.role, isReadOnly: false }}>
      <button type="button" onClick={() => setAccess(after)}>
        접근 상태 바꾸기
      </button>
      {children}
    </OfficeAccessProvider>
  );
}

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
