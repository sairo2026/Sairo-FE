// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { SESSION_CHANNEL_NAME } from "@/shared/session/session-broadcast";
import { SESSION_PRINCIPAL_STORAGE_PREFIX } from "@/shared/session/session-principal";
import { BrowserOnly, WebPurchaseOnly } from "./native-app";

afterEach(() => {
  cleanup();
  delete window.__SAIRO_APP__;
});

describe("사이로 앱 안에서 연 화면", () => {
  const page = <BrowserOnly>설치 안내</BrowserOnly>;

  it("브라우저에서는 설치 안내를 보인다", () => {
    render(page);
    expect(screen.queryByText("설치 안내")).not.toBeNull();
  });

  it("앱 안에서는 숨기고, 서버가 그린 첫 화면은 브라우저와 같다", () => {
    window.__SAIRO_APP__ = { platform: "android", version: "1.0.0" };
    expect(renderToString(page)).toContain("설치 안내");
    render(page);
    expect(screen.queryByText("설치 안내")).toBeNull();
  });

  it("구매 동작은 서버에 노출하지 않고 브라우저가 확인된 뒤에만 연다", () => {
    const guarded = (
      <WebPurchaseOnly fallback={<p>상태</p>}>
        <button>구매</button>
      </WebPurchaseOnly>
    );
    expect(renderToString(guarded)).not.toContain("구매");
    render(guarded);
    expect(screen.getByRole("button", { name: "구매" })).toBeTruthy();
  });

  it.each(["android", "ios"])(
    "문서 표식이 없어도 %s 앱에서는 구매 동작과 설치 안내를 만들지 않는다",
    (os) => {
      Object.defineProperty(navigator, "userAgent", {
        configurable: true,
        value: "Mozilla/5.0 SairoApp/1.0.0-internal-test (" + os + "; shell/1)",
      });
      try {
        render(
          <>
            {page}
            <WebPurchaseOnly fallback={<p>상태</p>}>
              <button>구매</button>
            </WebPurchaseOnly>
          </>,
        );
        expect(screen.getByText("상태")).toBeTruthy();
        expect(screen.queryByRole("button")).toBeNull();
        expect(screen.queryByText("설치 안내")).toBeNull();
      } finally {
        Reflect.deleteProperty(navigator, "userAgent");
      }
    },
  );

  it("앱이 로그아웃과 계정 변경을 알아차리는 이름을 바꾸지 않는다", () => {
    // Sairo-Mobile이 같은 이름을 읽는다. 바꾸려면 앱을 먼저 고쳐야 한다.
    expect(SESSION_CHANNEL_NAME).toBe("sairo-session");
    expect(`${SESSION_PRINCIPAL_STORAGE_PREFIX}member`).toBe("sairo:session-principal:member");
  });
});
