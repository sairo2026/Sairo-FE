"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { decideAccess } from "@/features/auth/model/access-policy";

/** 고객 화면에서 접근 가능한 매물 경로를 미리 준비한다. 목록 데이터는 메뉴 이동 시점에 요청한다. */
export function PrefetchPropertyRoute() {
  const { context } = useOfficeAccess();
  const router = useRouter();

  useEffect(() => {
    if (decideAccess(context, "/properties").kind !== "allow") return;
    router.prefetch("/properties", {
      kind: "full" as NonNullable<Parameters<typeof router.prefetch>[1]>["kind"],
    });

    // The route payload can be ready while its client module is still fetched on the first tap.
    // Warm the module only after access is known and the current screen has an idle slot.
    const preload = () => {
      void import("@/features/property/components/property-list-screen").catch(() => undefined);
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(preload, { timeout: 1_000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(preload, 300);
    return () => window.clearTimeout(id);
  }, [context, router]);

  return null;
}
