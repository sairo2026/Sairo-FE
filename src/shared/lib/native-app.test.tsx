// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { SESSION_CHANNEL_NAME } from "@/shared/session/session-broadcast";
import { SESSION_PRINCIPAL_STORAGE_PREFIX } from "@/shared/session/session-principal";
import { BrowserOnly } from "./native-app";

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

  it("앱이 로그아웃과 계정 변경을 알아차리는 이름을 바꾸지 않는다", () => {
    // Sairo-Mobile이 같은 이름을 읽는다. 바꾸려면 앱을 먼저 고쳐야 한다.
    expect(SESSION_CHANNEL_NAME).toBe("sairo-session");
    expect(`${SESSION_PRINCIPAL_STORAGE_PREFIX}member`).toBe("sairo:session-principal:member");
  });
});
