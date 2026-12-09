"use client";

import { useEffect } from "react";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { decideAccess } from "@/features/auth/model/access-policy";

/** 홈 표시가 끝난 뒤 인가된 매물 화면 코드만 미리 읽는다. 목록 데이터는 메뉴 이동 시점에 요청한다. */
export function PrefetchPropertyRoute() {
  const { context } = useOfficeAccess();

  useEffect(() => {
    if (decideAccess(context, "/properties").kind !== "allow") return;
    const preload = () => {
      void import("@/features/property/components/property-list-screen");
    };
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(preload, { timeout: 1_000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(preload, 500);
    return () => clearTimeout(id);
  }, [context]);

  return null;
}
