"use client";

import { useServerInsertedHTML } from "next/navigation";
import { useEffect } from "react";
import { useCspNonce } from "@/shared/lib/csp-nonce";
import {
  TEXT_SIZE_BOOT_SCRIPT,
  TEXT_SIZE_STORAGE_KEY,
  applyTextSize,
  parseTextSize,
  readStoredTextSize,
} from "@/shared/lib/text-size";

/**
 * 저장된 글자 크기를 화면에 적용한다.
 * 1) 서버가 보내는 HTML 머리말에 nonce가 붙은 짧은 스크립트를 넣어 첫 화면이 그려지기 전에 적용한다.
 * 2) 스크립트가 막히거나 실행되지 못해도 하이드레이션 뒤에 같은 값을 한 번 더 적용한다.
 * 3) 다른 탭에서 바꾼 값도 따라간다.
 */
export function TextSizeBoot() {
  const nonce = useCspNonce();
  useServerInsertedHTML(() => (
    <script
      id="sairo-text-size-boot"
      nonce={nonce}
      dangerouslySetInnerHTML={{ __html: TEXT_SIZE_BOOT_SCRIPT }}
    />
  ));

  useEffect(() => {
    applyTextSize(readStoredTextSize());
    function onStorage(event: StorageEvent) {
      if (event.key === TEXT_SIZE_STORAGE_KEY || event.key === null) {
        applyTextSize(parseTextSize(event.newValue));
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return null;
}
