// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isChunkLoadError } from "@/shared/lib/chunk-load-error";
import { GlobalErrorView, referenceFromDigest } from "./global-error-view";

afterEach(() => cleanup());

describe("새 버전 배포 뒤 화면 파일 불러오기 실패 판별", () => {
  it("브라우저·번들러가 내는 청크 로드 실패를 알아본다", () => {
    expect(isChunkLoadError(Object.assign(new Error("x"), { name: "ChunkLoadError" }))).toBe(true);
    expect(isChunkLoadError(new Error("Loading chunk 123 failed."))).toBe(true);
    expect(
      isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: /a.js")),
    ).toBe(true);
    expect(isChunkLoadError(new Error("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("Loading chunk app/home/page.js failed."))).toBe(true);
  });

  it("그 밖의 오류와 오류가 아닌 값은 청크 오류로 보지 않는다", () => {
    expect(isChunkLoadError(new Error("Cannot read properties of undefined"))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError("Loading chunk 1 failed")).toBe(false);
    expect(isChunkLoadError(new Error("Failed to load chunk size from config"))).toBe(false);
    expect(isChunkLoadError(new Error("Failed to load chunk /_next/static/chunks/a.js"))).toBe(
      true,
    );
  });
});

describe("루트 오류 화면", () => {
  it("새 버전 때문이면 새로고침을 안내하고 입력 내용이 남지 않았을 수 있다고 알린다", async () => {
    const onReload = vi.fn();
    render(<GlobalErrorView error={new Error("Loading chunk 9 failed.")} onReload={onReload} />);
    expect(screen.getByRole("main")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("화면 파일을 불러오지 못했습니다");
    expect(screen.getByRole("alert").textContent).toContain("연결이 잠시 불안정할 때");
    expect(screen.getByRole("alert").textContent).toContain("저장되지 않았을 수 있으니");
    await userEvent.setup().click(screen.getByRole("button", { name: "새로고침" }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("원인을 모르는 오류는 원인을 단정하지 않고 숫자 digest만 오류 참조번호로 보인다", () => {
    const error = Object.assign(new Error("boom"), { digest: "1234567890" });
    render(<GlobalErrorView error={error} onReload={vi.fn()} />);
    const text = screen.getByRole("main").textContent ?? "";
    expect(text).toContain("원인은 아직 확인되지 않았습니다");
    expect(text).toContain("오류 참조번호: 1234567890");
    expect(screen.getByRole("link", { name: "홈으로" }).getAttribute("href")).toBe("/home");
  });

  it("숫자가 아닌 digest나 오류 문구는 화면에 내지 않는다", () => {
    const error = Object.assign(new Error("secret stack detail"), { digest: "internal details" });
    render(<GlobalErrorView error={error} onReload={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).not.toContain("secret stack detail");
    expect(screen.getByRole("alert").textContent).not.toContain("internal details");
    expect(referenceFromDigest("12345")).toBe("12345");
    expect(referenceFromDigest("abc")).toBeNull();
    expect(referenceFromDigest(undefined)).toBeNull();
  });
});
