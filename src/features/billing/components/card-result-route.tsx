"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { CardResultScreen } from "./card-screen";

export function CardResultRoute() {
  const params = useSearchParams();
  // URL을 정리한 뒤에도 현재 인증 결과는 화면의 메모리에 유지한다.
  const [callback] = useState(() => ({
    authKey: params.get("authKey"),
    customerKey: params.get("customerKey"),
    version: params.get("v"),
    failCode: params.get("code"),
    failedCallback: params.has("code") || params.has("message"),
    checkingRegistration: params.get("status") === "checking",
  }));
  return <CardResultScreen {...callback} />;
}
