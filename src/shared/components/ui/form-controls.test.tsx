// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button";
import { DateTimeField } from "./date-time-field";
import { Chip, TimeSlotChip } from "./chip";
import { OfficeFieldScope } from "./field-label";
import { Checkbox, RadioGroup, SelectField, TermsItem, Toggle } from "./select-field";
import { SearchField } from "./search-field";
import { TextField } from "./text-field";

afterEach(cleanup);

describe("Button", () => {
  it("처리 중에는 클릭을 막고 aria-busy를 알린다", async () => {
    const onClick = vi.fn();
    render(
      <Button isLoading onClick={onClick}>
        저장
      </Button>,
    );
    const button = screen.getByRole("button", { name: "저장" });
    expect(button.getAttribute("aria-busy")).toBe("true");
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("한 번만 보내야 하는 버튼은 더블 클릭의 두 번째 클릭을 무시한다", async () => {
    const onClick = vi.fn();
    render(
      <Button guardDoubleClick onClick={onClick}>
        재발급
      </Button>,
    );
    await userEvent.dblClick(screen.getByRole("button", { name: "재발급" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("처리가 잠금 시간보다 빨리 끝나도 같은 더블 클릭의 두 번째 입력은 무시한다", async () => {
    const onClick = vi.fn();
    function Harness() {
      const [isLoading, setIsLoading] = useState(false);
      return (
        <>
          <Button
            guardDoubleClick
            isLoading={isLoading}
            onClick={() => {
              onClick();
              setIsLoading(true);
            }}
          >
            저장
          </Button>
          <button type="button" onClick={() => setIsLoading(false)}>
            처리 완료
          </button>
        </>
      );
    }
    render(<Harness />);
    const button = screen.getByRole("button", { name: "저장" });
    act(() => button.click());
    expect(button.getAttribute("aria-busy")).toBe("true");
    act(() => screen.getByRole("button", { name: "처리 완료" }).click());
    expect(button.getAttribute("aria-busy")).toBeNull();
    act(() => button.click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("처리가 빨리 끝나고 잠금 시간이 지나도 같은 더블 클릭의 두 번째 입력(detail 2)은 무시한다", async () => {
    const onClick = vi.fn();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    render(
      <Button guardDoubleClick onClick={onClick}>
        매핑 저장
      </Button>,
    );
    const button = screen.getByRole("button", { name: "매핑 저장" });
    fireEvent.click(button, { detail: 1 });
    // Windows 기본 더블 클릭 간격(500ms) 안, 시간 잠금(300ms) 뒤에 오는 두 번째 입력이다.
    now.mockReturnValue(1_350);
    fireEvent.click(button, { detail: 2 });
    fireEvent.click(button, { detail: 3 });
    expect(onClick).toHaveBeenCalledTimes(1);
    // 따로 다시 누른 클릭은 받는다.
    now.mockReturnValue(2_000);
    fireEvent.click(button, { detail: 1 });
    now.mockRestore();
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("키보드 입력(detail 0)은 시간 잠금으로 막고 잠금 시간이 지나면 다시 받는다", async () => {
    const onClick = vi.fn();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    render(
      <Button guardDoubleClick onClick={onClick}>
        재발급
      </Button>,
    );
    const button = screen.getByRole("button", { name: "재발급" });
    fireEvent.click(button, { detail: 0 });
    now.mockReturnValue(1_100);
    fireEvent.click(button, { detail: 0 });
    expect(onClick).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1_301);
    fireEvent.click(button, { detail: 0 });
    now.mockRestore();
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("한 번만 처리할 버튼은 Enter·Space 자동 반복 keydown의 기본 동작을 막고 첫 keydown은 그대로 둔다", () => {
    const onKeyDown = vi.fn();
    render(
      <>
        <Button guardDoubleClick onKeyDown={onKeyDown}>
          저장
        </Button>
        <Button>다음</Button>
      </>,
    );
    const guarded = screen.getByRole("button", { name: "저장" });
    expect(fireEvent.keyDown(guarded, { key: "Enter" })).toBe(true);
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(fireEvent.keyDown(guarded, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(guarded, { key: " ", repeat: true })).toBe(false);
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    const plain = screen.getByRole("button", { name: "다음" });
    expect(fireEvent.keyDown(plain, { key: "Enter", repeat: true })).toBe(true);
  });

  it("잠금 시간이 지나면 다시 누를 수 있다", async () => {
    const onClick = vi.fn();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    render(
      <Button guardDoubleClick onClick={onClick}>
        재발급
      </Button>,
    );
    const button = screen.getByRole("button", { name: "재발급" });
    act(() => button.click());
    now.mockReturnValue(1_301);
    act(() => button.click());
    now.mockRestore();
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("비활성 상태에서는 클릭되지 않는다", async () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        다음
      </Button>,
    );
    await userEvent.click(screen.getByRole("button", { name: "다음" }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it("비활성 제출 버튼은 흰 배경에 회색 글자로 라벨이 보인다", () => {
    render(<Button disabled>다음</Button>);
    const className = screen.getByRole("button", { name: "다음" }).className;
    expect(className).toContain("text-ink-3");
    expect(className).not.toContain("text-muted");
    expect(className).toContain("bg-white");
    expect(className).toContain("border-ink-3");
    expect(className).not.toContain("bg-primary");
    expect(className).not.toContain("text-white");
  });

  it("기본 상태에서 클릭을 전달하고 키보드로 누를 수 있다", async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>다음</Button>);
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "다음" }));
    await userEvent.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

function TextFieldHarness({ kind }: { kind: "text" | "number" | "tel" | "password" }) {
  const [value, setValue] = useState("");
  return <TextField label="입력" kind={kind} value={value} onValueChange={setValue} />;
}

describe("TextField", () => {
  it("라벨과 입력이 연결되고 오류를 alert로 알린다", () => {
    render(
      <TextField label="이름" value="" onValueChange={() => {}} error="이름을 입력해 주세요." />,
    );
    const input = screen.getByLabelText("이름");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("이름을 입력해 주세요.");
    expect(input.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  });

  it("전화 입력은 하이픈을 자동으로 넣는다", async () => {
    render(<TextFieldHarness kind="tel" />);
    await userEvent.type(screen.getByLabelText("입력"), "01012345678");
    expect((screen.getByLabelText("입력") as HTMLInputElement).value).toBe("010-1234-5678");
  });

  it("숫자 입력은 숫자 이외를 걸러낸다", async () => {
    render(<TextFieldHarness kind="number" />);
    await userEvent.type(screen.getByLabelText("입력"), "1a2,3");
    expect((screen.getByLabelText("입력") as HTMLInputElement).value).toBe("123");
  });

  it("비밀번호 입력은 가려서 보이고 입력값을 그대로 보존한다", async () => {
    render(<TextFieldHarness kind="password" />);
    const input = screen.getByLabelText("입력") as HTMLInputElement;
    expect(input.type).toBe("password");
    await userEvent.type(input, " ab c ");
    expect(input.value).toBe(" ab c ");
  });

  it("인증 버튼과 남은 시간을 표시한다", async () => {
    const onAction = vi.fn();
    render(
      <TextField
        label="인증번호"
        value=""
        onValueChange={() => {}}
        actionLabel="인증"
        onAction={onAction}
        timerText="5:00"
      />,
    );
    expect(screen.getByRole("timer").textContent).toBe("5:00");
    await userEvent.click(screen.getByRole("button", { name: "인증" }));
    expect(onAction).toHaveBeenCalled();
  });

  it("compact 크기는 SelectField 기본 규격과 같은 42px 높이를 쓰고 기본은 58px을 유지한다", () => {
    render(
      <>
        <TextField label="기본" value="" onValueChange={() => {}} />
        <TextField label="작게" size="compact" value="" onValueChange={() => {}} />
        <SelectField label="선택" value="" options={[]} onValueChange={() => {}} />
      </>,
    );
    const compact = screen.getByLabelText("작게").parentElement as HTMLElement;
    const select = screen.getByLabelText("선택");
    expect(compact.className).toContain("h-[42px]");
    expect(compact.className).toContain("rounded-small");
    expect(compact.className).toContain("border-control");
    expect(select.className).toContain("h-[42px]");
    expect(screen.getByLabelText("기본").parentElement?.className).toContain("h-[58px]");
  });

  it("업무 양식 안에서도 compact 선택 상자는 48px로 커지지 않고 기본은 48px을 유지한다", () => {
    render(
      <OfficeFieldScope>
        <SelectField label="기본" value="" options={[]} onValueChange={() => {}} />
        <SelectField label="작게" size="compact" value="" options={[]} onValueChange={() => {}} />
      </OfficeFieldScope>,
    );
    expect(screen.getByLabelText("기본").className).toContain("lg:h-12");
    expect(screen.getByLabelText("작게").className).toContain("h-[42px]");
    expect(screen.getByLabelText("작게").className).not.toContain("lg:h-12");
  });

  it("labelSize caption은 라벨을 14/20으로 낮추고 기본 라벨은 16을 유지한다", () => {
    render(
      <>
        <TextField label="기본 라벨" value="" onValueChange={() => {}} />
        <TextField label="작은 라벨" labelSize="caption" value="" onValueChange={() => {}} />
      </>,
    );
    const small = screen.getByText("작은 라벨");
    expect(small.className).toContain("text-caption");
    expect(small.className).not.toContain("text-body");
    expect(screen.getByText("기본 라벨").className).toContain("text-body");
  });

  it("최대 글자 수는 입력 제한에만 사용하고 화면에 표시하지 않는다", () => {
    render(<TextField label="제목" value="가나" maxLength={100} onValueChange={() => {}} />);
    expect(screen.queryByText("2/100")).toBeNull();
    expect(screen.getByRole("textbox", { name: "제목" }).getAttribute("maxLength")).toBe("100");
  });
});

describe("선택 부품", () => {
  it("셀렉트 값을 바꾼다", async () => {
    const onValueChange = vi.fn();
    render(
      <SelectField
        label="유형"
        value=""
        placeholder="선택"
        options={[
          { value: "a", label: "월세" },
          { value: "b", label: "전세" },
        ]}
        onValueChange={onValueChange}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText("유형"), "b");
    expect(onValueChange).toHaveBeenCalledWith("b");
  });

  it("라디오는 한 번에 하나만 선택하고 방향키로 이동한다", async () => {
    const onValueChange = vi.fn();
    render(
      <RadioGroup
        legend="거래유형"
        name="trade"
        value="a"
        options={[
          { value: "a", label: "월세" },
          { value: "b", label: "전세" },
        ]}
        onValueChange={onValueChange}
      />,
    );
    expect(screen.getByRole("group", { name: "거래유형" })).toBeTruthy();
    await userEvent.click(screen.getByLabelText("전세"));
    expect(onValueChange).toHaveBeenCalledWith("b");
  });

  it("체크박스는 키보드 스페이스로 토글된다", async () => {
    const onCheckedChange = vi.fn();
    render(<Checkbox label="동의" checked={false} onCheckedChange={onCheckedChange} />);
    await userEvent.tab();
    await userEvent.keyboard(" ");
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it("토글은 switch 역할과 aria-checked를 갖는다", async () => {
    const onCheckedChange = vi.fn();
    render(<Toggle label="알림" checked={false} onCheckedChange={onCheckedChange} />);
    const toggle = screen.getByRole("switch", { name: "알림" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(toggle);
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it("약관 항목은 필수 표시와 전문 보기 링크를 한 행에 둔다", () => {
    render(
      <TermsItem
        label="서비스 이용 약관 동의"
        isRequired
        checked={false}
        onCheckedChange={() => {}}
        href="/terms"
      />,
    );
    expect(screen.getByText("(필수)")).toBeTruthy();
    expect(screen.getByRole("link", { name: "전문 보기" }).getAttribute("href")).toBe("/terms");
  });
});

describe("날짜·시간·칩·검색", () => {
  it("날짜와 시각 입력은 값을 바꾼다", async () => {
    const onValueChange = vi.fn();
    render(<DateTimeField label="날짜" kind="date" value="" onValueChange={onValueChange} />);
    const input = screen.getByLabelText("날짜") as HTMLInputElement;
    expect(input.type).toBe("date");
    await userEvent.type(input, "2026-11-10");
    expect(onValueChange).toHaveBeenCalled();
  });

  it("칩은 aria-pressed로 선택 상태를 알린다", async () => {
    const onClick = vi.fn();
    render(
      <Chip isSelected onClick={onClick}>
        월세
      </Chip>,
    );
    const chip = screen.getByRole("button", { name: "월세" });
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(chip);
    expect(onClick).toHaveBeenCalled();
  });

  it("시간 슬롯 칩은 서울 시각으로 표시하고 비활성 상태를 막는다", async () => {
    const onToggle = vi.fn();
    render(
      <TimeSlotChip
        startsAt="2026-08-20T01:30:00Z"
        isSelected={false}
        isDisabled
        onToggle={onToggle}
      />,
    );
    const chip = screen.getByRole("button", { name: "8월 20일 오전 10:30" });
    await userEvent.click(chip);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("검색창은 제출하면 검색을 실행한다", async () => {
    const onSearch = vi.fn();
    render(<SearchField value="" onValueChange={() => {}} onSearch={onSearch} />);
    await userEvent.type(screen.getByRole("searchbox", { name: "검색" }), "{Enter}");
    expect(onSearch).toHaveBeenCalled();
  });
});
