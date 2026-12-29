// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { MemberSelectField } from "./member-select-field";

afterEach(cleanup);

function setup() {
  const props = {
    label: "담당자",
    value: "1",
    onValueChange: vi.fn(),
    options: [
      { value: "", label: "전체" },
      ...Array.from({ length: 100 }, (_, i) => ({
        value: String(i + 1),
        label: "직원 " + (i + 1),
      })),
      { value: "101", label: "홍 길동" },
      { value: "102", label: "홍길동 제외", isDisabled: true },
      { value: "direct-entry", label: "+ 직접 입력" },
    ],
  };
  const submit = vi.fn();
  const view = render(
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <MemberSelectField {...props} />
    </form>,
  );
  const user = userEvent.setup();
  const button = screen.getByRole("button", { name: "구성원 이름 검색" });
  return { props, button, user, submit, view };
}

it("100번째 이후 한글 이름을 찾고 조합 확정과 후보 선택을 구분한다", async () => {
  const { props, button, user, submit } = setup();
  await user.click(button);
  const input = screen.getByRole("combobox", { name: "구성원 이름" });
  expect(document.activeElement).toBe(input);
  await user.type(input, "홍길 동");
  expect(
    screen.getByRole("listbox", { name: "담당자 후보" }).querySelectorAll('[role="option"]'),
  ).toHaveLength(1);
  await user.keyboard("{Enter}{ArrowDown}");
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(props.onValueChange).not.toHaveBeenCalled();
  await user.keyboard("{Enter}");
  expect(props.onValueChange).toHaveBeenCalledExactlyOnceWith("101");
  expect(submit).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button);
});

it("이름을 조합하는 도중에도 맞는 담당자가 사라지지 않는다", async () => {
  const { button, user } = setup();
  await user.click(button);
  const input = screen.getByRole("combobox", { name: "구성원 이름" });
  fireEvent.compositionStart(input);
  for (const typed of ["호", "홍", "홍ㄱ", "홍기", "홍길"]) {
    fireEvent.change(input, { target: { value: typed } });
    const list = screen.getByRole("listbox", { name: "담당자 후보" });
    expect(within(list).getByRole("option", { name: "홍 길동" })).not.toBeNull();
    expect(screen.queryByText("일치하는 담당자가 없습니다.")).toBeNull();
  }
});

it("없는 이름과 닫기는 원래 담당자를 변경하지 않는다", async () => {
  const { props, button, user } = setup();
  await user.click(button);
  await user.keyboard("직접 입력");
  expect(screen.getByText("일치하는 담당자가 없습니다.")).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(props.onValueChange).not.toHaveBeenCalled();
  expect((screen.getByRole("combobox", { name: "담당자" }) as HTMLSelectElement).value).toBe("1");
});

it("후보를 클릭할 수 있고 권한을 잃으면 검색도 닫힌다", async () => {
  const { props, button, user, view } = setup();
  await user.click(button);
  await user.keyboard("홍길");
  await user.click(within(screen.getByRole("listbox")).getByRole("option"));
  expect(props.onValueChange).toHaveBeenCalledExactlyOnceWith("101");
  await user.click(button);
  view.rerender(<MemberSelectField {...props} disabled />);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("동명이인을 구분하고 표시를 위해 남긴 이전 담당자는 검색하지 않는다", async () => {
  const user = userEvent.setup();
  render(
    <MemberSelectField
      label="담당자"
      value="3"
      onValueChange={vi.fn()}
      searchableMembers={[{ membershipId: 1 }, { membershipId: 2 }]}
      options={[
        { value: "1", label: "김가람" },
        { value: "2", label: "김 가람" },
        { value: "3", label: "이전 직원" },
      ]}
    />,
  );
  expect(screen.getByRole("option", { name: "김가람 (구성원 번호 1)" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "구성원 이름 검색" }));
  const list = within(screen.getByRole("listbox"));
  expect(list.getAllByRole("option")).toHaveLength(2);
  expect(list.getByText("김 가람 (구성원 번호 2)")).toBeTruthy();
  expect(list.queryByText("이전 직원")).toBeNull();
});

it("구성원 조회 전후로 처음 받은 선택칸과 키보드 초점을 유지한다", () => {
  const props = { label: "담당자", value: "", onValueChange: vi.fn() };
  const view = render(<MemberSelectField {...props} options={[]} />);
  const select = screen.getByRole("combobox", { name: "담당자" });
  select.focus();
  view.rerender(
    <MemberSelectField
      {...props}
      options={[
        { value: "1", label: "첫 직원" },
        { value: "2", label: "둘째 직원" },
      ]}
    />,
  );
  expect(screen.getByRole("combobox", { name: "담당자" })).toBe(select);
  expect(document.activeElement).toBe(select);
  expect(within(select).getAllByRole("option")).toHaveLength(2);
});
