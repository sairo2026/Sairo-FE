// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { CallLink } from "./call-link";

afterEach(cleanup);

describe("전화 연결", () => {
  it("명시적으로 누를 때만 번호를 복사하고 거절 시 해결 방법을 안내한다", async () => {
    const user = userEvent.setup();
    const write = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("denied"));
    try {
      render(<CallLink phone="+82 10-1234-5678" name="모의" />);
      const copy = screen.getByRole("button", { name: "모의님 번호 복사" });
      expect(write).not.toHaveBeenCalled();
      await user.click(copy);
      expect(write).toHaveBeenCalledWith("01012345678");
      expect(await screen.findByText("번호를 복사했습니다.")).not.toBeNull();
      await user.click(copy);
      expect(await screen.findByText(/클립보드 권한/)).not.toBeNull();
    } finally {
      write.mockRestore();
    }
  });

  it("숫자만 남긴 tel: 주소와 대상 이름이 담긴 접근성 이름을 가진다", () => {
    render(<CallLink phone="010-1234-5678" name="김수요" />);
    const link = screen.getByRole("link", { name: "김수요님께 전화" });
    expect(link.getAttribute("href")).toBe("tel:01012345678");
    // 번호를 새로 보여주지 않고 '전화'만 보인다.
    expect(link.textContent).toBe("전화");
  });

  it("+82 번호도 국내 형식으로 연결한다", () => {
    render(<CallLink phone="+82 10-1234-5678" name="김수요" />);
    expect(screen.getByRole("link", { name: "김수요님께 전화" }).getAttribute("href")).toBe(
      "tel:01012345678",
    );
  });

  it("같은 대상의 다른 번호는 접근성 이름으로 구분한다", () => {
    render(<CallLink phone="02-123-4567" name="김수요" via="보조 연락처" />);
    expect(
      screen.getByRole("link", { name: "김수요님께 보조 연락처로 전화" }).getAttribute("href"),
    ).toBe("tel:021234567");
  });

  it("이름이 없으면 전화 걸기로 읽힌다", () => {
    render(<CallLink phone="1588-1234" />);
    expect(screen.getByRole("link", { name: "전화 걸기" }).getAttribute("href")).toBe(
      "tel:15881234",
    );
  });

  it("모바일에서 44px 이상의 눌림 영역을 갖고 데스크톱에서는 보조 링크로 줄어든다", () => {
    render(<CallLink phone="010-1234-5678" name="김수요" />);
    const className = screen.getByRole("link", { name: "김수요님께 전화" }).className;
    expect(className).toContain("h-11");
    expect(className).toContain("min-w-11");
    expect(className).toContain("sm:bg-transparent");
  });

  it.each([null, undefined, "", "   ", "-", "미확인", "010-1234", "abc", "010-1234-5678 내선 3"])(
    "번호가 %j이면 버튼을 그리지 않는다",
    (phone) => {
      const { container } = render(<CallLink phone={phone} name="김수요" />);
      expect(container.innerHTML).toBe("");
      expect(screen.queryByRole("link")).toBeNull();
    },
  );
});
