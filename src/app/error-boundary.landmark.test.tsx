// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import RootError from "./error";
import NotFound from "./not-found";

describe("전역 오류 화면의 주 영역", () => {
  afterEach(cleanup);

  it("라우트 오류의 제목을 단일 주 영역에 표시한다", () => {
    render(<RootError error={new Error("fixture")} retry={vi.fn()} />);

    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(within(screen.getByRole("main")).getByRole("heading").textContent).toBe(
      "문제가 발생했습니다",
    );
  });

  it("다시 시도는 retry로 다시 불러온다", async () => {
    const retry = vi.fn();
    const reset = vi.fn();
    render(<RootError error={new Error("fixture")} retry={retry} reset={reset} />);

    await userEvent.setup().click(screen.getByRole("button", { name: "다시 시도" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
  });

  it("화면 파일을 불러오지 못하면 새로고침을 안내하고 단일 주 영역을 유지한다", () => {
    render(<RootError error={new Error("Loading chunk 7 failed.")} retry={vi.fn()} />);

    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(within(screen.getByRole("main")).getByRole("heading").textContent).toBe(
      "화면 파일을 불러오지 못했습니다",
    );
    expect(screen.getByRole("button", { name: "새로고침" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
  });

  it("없는 주소의 제목을 단일 주 영역에 표시한다", () => {
    render(<NotFound />);

    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(within(screen.getByRole("main")).getByRole("heading").textContent).toBe(
      "페이지를 찾을 수 없습니다",
    );
  });
});
