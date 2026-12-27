"use client";

import { useEffect } from "react";
import type { ReactNode } from "react";
import { AuthEventsProvider } from "@/features/auth/components/auth-events-provider";
import { purgeLegacySignupStorage } from "@/features/auth/model/signup-draft";
import { QueryProvider } from "@/shared/api/query-provider";
import { OfflineBanner } from "@/shared/components/feedback/offline-banner";
import { RegisterPwaWorker } from "@/shared/components/register-pwa-worker";
import { ReloadOnPageRestore } from "@/shared/session/reload-on-page-restore";
// Capture the browser's one-time PWA prompt before navigating to /install.
import "@/shared/lib/install-prompt";
import { MockProvider } from "./mock-provider";

/**
 * 예전 버전이 localStorage에 남긴 가입 입력·변경 중 새 이메일(이름·이메일·휴대폰 포함)을 어느 화면으로 들어와도
 * 앱이 열릴 때 한 번 지운다. 가입·연락처 변경 화면을 한 번도 열지 않은 브라우저에도 남지 않게 한다.
 */
function LegacySignupStorageCleanup() {
  useEffect(() => {
    purgeLegacySignupStorage();
  }, []);
  return null;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <MockProvider>
      <QueryProvider>
        <AuthEventsProvider>
          <LegacySignupStorageCleanup />
          <ReloadOnPageRestore />
          <RegisterPwaWorker />
          <OfflineBanner />
          {children}
        </AuthEventsProvider>
      </QueryProvider>
    </MockProvider>
  );
}
