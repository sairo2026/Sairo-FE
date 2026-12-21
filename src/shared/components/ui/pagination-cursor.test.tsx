// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Pagination } from "./pagination";

afterEach(cleanup);

describe("Pagination 처음·끝으로·끝 표시", () => {
  it("쪽 번호로 갈 수 없는 깊은 번호는 감추고 현재 쪽은 항상 보인다", () => {
    render(
      <Pagination
        label="목록"
        page={401}
        pageCount={405}
        hasNext
        hasPrevious
        reachable={(n) => (n - 1) * 25 < 10_000}
        onPageChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "1쪽" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "401쪽" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "405쪽" })).toBeNull();
    expect(screen.queryByRole("button", { name: "402쪽" })).toBeNull();
  });

  it("처음·끝으로 단추는 넘긴 동작을 부르고, 처음은 이전 쪽 유무와 관계없이 쓸 수 있다", async () => {
    const user = userEvent.setup();
    const onFirst = vi.fn();
    const onLast = vi.fn();
    render(
      <Pagination
        label="목록"
        page={1}
        hasNext
        hasPrevious={false}
        onFirst={onFirst}
        onLast={onLast}
        onPageChange={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "처음" }));
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    expect(onFirst).toHaveBeenCalledTimes(1);
    expect(onLast).toHaveBeenCalledTimes(1);
  });

  it("현재 쪽 단추를 눌러도 쪽 이동을 부르지 않는다", async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    render(
      <Pagination
        label="목록"
        page={1}
        currentLabel="끝"
        hasNext={false}
        hasPrevious
        onPageChange={onPageChange}
      />,
    );
    await user.click(screen.getByRole("button", { name: "끝 (현재 쪽)" }));
    expect(onPageChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "이전" }));
    expect(onPageChange).toHaveBeenCalledWith(0);
  });

  it("단추를 넘기지 않으면 처음·끝으로는 나오지 않는다", () => {
    render(<Pagination label="목록" page={1} hasNext onPageChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "처음" })).toBeNull();
    expect(screen.queryByRole("button", { name: "끝으로" })).toBeNull();
  });
});
