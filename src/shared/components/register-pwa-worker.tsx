"use client";

import { useEffect } from "react";

export function RegisterPwaWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_API_MOCKING === "enabled")
      return;
    if (!("serviceWorker" in navigator)) return;

    void navigator.serviceWorker
      .register("/sairo-pwa.js", { updateViaCache: "none" })
      .catch(() => undefined);
  }, []);

  return null;
}
