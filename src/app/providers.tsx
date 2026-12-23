"use client";

import type { ReactNode } from "react";
import { AuthEventsProvider } from "@/features/auth/components/auth-events-provider";
import { QueryProvider } from "@/shared/api/query-provider";
import { OfflineBanner } from "@/shared/components/feedback/offline-banner";
import { RegisterPwaWorker } from "@/shared/components/register-pwa-worker";
import { ReloadOnPageRestore } from "@/shared/session/reload-on-page-restore";
// Capture the browser's one-time PWA prompt before navigating to /install.
import "@/shared/lib/install-prompt";
import { MockProvider } from "./mock-provider";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <MockProvider>
      <QueryProvider>
        <AuthEventsProvider>
          <ReloadOnPageRestore />
          <RegisterPwaWorker />
          <OfflineBanner />
          {children}
        </AuthEventsProvider>
      </QueryProvider>
    </MockProvider>
  );
}
