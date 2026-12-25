// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LinkConsentPage } from "./link-consent-page";

afterEach(() => cleanup());

describe("동의 원문 문서 페이지", () => {
  it("고객·승인자 동의 원문을 자리 표시 그대로 보여 준다", () => {
    const { unmount } = render(<LinkConsentPage audience="customer" />);
    expect(
      screen.getByRole("heading", { name: "고객 링크 개인정보 수집·이용 동의" }),
    ).not.toBeNull();
    expect(
      screen.getByText(
        "보관: 이 링크의 사용 기한이 끝나거나 링크가 폐기된 날부터 {보관 일수}일이 지나면 삭제합니다.",
      ),
    ).not.toBeNull();
    unmount();
    render(<LinkConsentPage audience="approver" />);
    expect(
      screen.getByRole("heading", { name: "승인자 링크 개인정보 수집·이용 동의" }),
    ).not.toBeNull();
    expect(screen.getByText(/이 경우 링크를 보내 준 사무소에 문의해 주세요/)).not.toBeNull();
  });
});
