// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  resetDocumentFragmentTokenForTest,
  takeDocumentFragmentToken,
} from "./document-fragment-token";

const TOKEN = "NzAwMToxNzYyNzM2NDAwMDAw.approver-token-primary-0001";

afterEach(() => {
  resetDocumentFragmentTokenForTest();
  window.history.replaceState(null, "", "/");
});

describe("문서 fragment 토큰", () => {
  it("처음 연 주소의 토큰을 돌려주고 주소에서 fragment를 지운다", () => {
    window.history.replaceState(null, "", `/approver/account/login#${TOKEN}`);
    expect(takeDocumentFragmentToken("/approver/account/login")).toBe(TOKEN);
    expect(window.location.pathname).toBe("/approver/account/login");
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");
  });

  it("같은 문서에서 다시 나타난 fragment는 쓰지 않고 주소에서만 지운다", () => {
    window.history.replaceState(null, "", `/approver/account/login#${TOKEN}`);
    takeDocumentFragmentToken("/approver/account/login");
    window.history.replaceState(null, "", `/approver/account/login#${TOKEN}`);
    expect(takeDocumentFragmentToken("/approver/account/login")).toBeNull();
    expect(window.location.hash).toBe("");
  });

  it("fragment 없이 처음 열어도 그 뒤의 fragment는 쓰지 않는다", () => {
    window.history.replaceState(null, "", "/approver/account/login");
    expect(takeDocumentFragmentToken("/approver/account/login")).toBeNull();
    window.history.replaceState(null, "", `/approver/account/login#${TOKEN}`);
    expect(takeDocumentFragmentToken("/approver/account/login")).toBeNull();
    expect(window.location.hash).toBe("");
  });
});
