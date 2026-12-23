"use client";

import type { CSSProperties } from "react";
import { isChunkLoadError } from "@/shared/lib/chunk-load-error";

/**
 * 루트 레이아웃 자체가 실패했을 때 쓰는 최후의 화면이다. 전역 스타일이 없는 상태이므로 인라인 스타일만 쓴다.
 * 서버가 알려 준 digest는 숫자일 때만 오류 참조번호로 보인다.
 */
const COPY = {
  chunk: {
    title: "새 버전으로 바뀌어 화면을 불러오지 못했습니다",
    description:
      "사이로가 업데이트되어 이전 화면 파일을 찾을 수 없습니다. 새로고침하면 최신 화면이 열립니다. 입력하던 내용은 저장되지 않았을 수 있으니 새로고침 전에 확인해 주세요.",
  },
  generic: {
    title: "화면을 표시하지 못했습니다",
    description:
      "예기치 않은 문제로 화면을 표시하지 못했습니다. 원인은 아직 확인되지 않았습니다. 새로고침한 뒤에도 같으면 오류 참조번호와 함께 고객지원에 문의해 주세요. 입력하던 내용은 저장되지 않았을 수 있습니다.",
  },
} as const;

const wrap: CSSProperties = {
  minHeight: "100vh",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 16,
  padding: "64px 16px",
  textAlign: "center",
  fontFamily: "system-ui, -apple-system, 'Segoe UI', 'Malgun Gothic', sans-serif",
  color: "#1a1b2e",
  background: "#f8f9fe",
};

const primaryButton: CSSProperties = {
  height: 48,
  padding: "0 40px",
  border: 0,
  borderRadius: 12,
  background: "#3335a6",
  color: "#fff",
  fontWeight: 700,
  fontSize: 16,
  cursor: "pointer",
};

const linkButton: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  height: 48,
  padding: "0 40px",
  border: "1px solid #d5d7e8",
  borderRadius: 12,
  color: "#3a3c55",
  fontWeight: 500,
  fontSize: 16,
  textDecoration: "none",
};

export function referenceFromDigest(digest: unknown): string | null {
  return typeof digest === "string" && /^\d{1,12}$/.test(digest) ? digest : null;
}

export function GlobalErrorView({ error, onReload }: { error: unknown; onReload: () => void }) {
  const copy = isChunkLoadError(error) ? COPY.chunk : COPY.generic;
  const reference = referenceFromDigest(
    typeof error === "object" && error !== null && "digest" in error ? error.digest : undefined,
  );
  return (
    <main role="alert" style={wrap}>
      <h1 style={{ margin: 0, fontSize: 24 }}>{copy.title}</h1>
      <p style={{ margin: 0, maxWidth: 420, lineHeight: 1.6, wordBreak: "keep-all" }}>
        {copy.description}
      </p>
      {reference ? <p style={{ margin: 0, fontSize: 14 }}>오류 참조번호: {reference}</p> : null}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
        <button type="button" style={primaryButton} onClick={onReload}>
          새로고침
        </button>
        {/* 루트 레이아웃이 깨진 상태라 클라이언트 라우터를 쓰지 않고 문서를 새로 연다. */}
        <a href="/home" style={linkButton}>
          홈으로
        </a>
      </div>
    </main>
  );
}
