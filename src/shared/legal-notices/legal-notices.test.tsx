// @vitest-environment jsdom
import { cleanup, render, renderHook, screen } from "@testing-library/react";
import { act } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as PortModule from "./confirmation-port";
import { LegalNoticeBox } from "./legal-notice-box";
import { RoleChangeNoticeDialog } from "./role-change-notice-dialog";
import { LEGAL_NOTICE_MODE, getLegalNoticeMode } from "./mode";
import {
  INVITE_ACCEPT_NOTICE,
  LEGAL_NOTICE_VERSION,
  OFFICE_REGISTER_NOTICE,
  ROLE_CHANGE_NOTICE,
  SIGNUP_NOTICE,
  STAFF_APPROVE_NOTICE,
  STAFF_REQUEST_NOTICE,
} from "./notices";
import { useLegalNoticeGate } from "./use-legal-notice-gate";

const port = vi.hoisted(() => ({ record: vi.fn() }));

vi.mock("./confirmation-port", () => ({
  recordLegalNoticeConfirmation: port.record,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  port.record.mockReset();
});

// 확정안 v1 원문. 상수를 다시 읽지 않고 문서의 문장을 그대로 옮겨 적어 상수와 대조한다.
const COPY = {
  signup: {
    title: "서비스 이용 권한 안내",
    body: "사이로는 공인중개사무소의 업무와 정보 관리를 돕는 소프트웨어 서비스입니다. 이용자를 대신해 부동산 중개행위를 하거나 공인중개사 자격을 부여하지 않습니다. 사이로에서 정해지는 계정 역할(대표·직원)과 기능 이용 권한은 법에 따른 중개행위 권한과 별개입니다.",
    check: "위 내용을 확인했습니다.",
  },
  office: {
    title: "사무소 대표 안내",
    body: "사무소 대표는 공인중개사법 등 관계 법령에 따른 의무를 지킬 책임이 있습니다. 직원의 고용 신고, 법으로 정한 인원 제한, 직원의 업무 범위 관리가 여기에 포함됩니다. 직원의 업무상 행위에 대한 책임은 사무소 대표에게 있을 수 있습니다. 사이로는 고용 신고를 대신하거나 직원의 자격·인원 제한을 확인하거나 보증하지 않습니다.",
    check: "사무소 대표로서 위 내용을 확인했습니다.",
  },
  staff: {
    title: "직원 계정 안내",
    body: "직원 계정은 사이로 서비스를 이용하는 권한입니다. 공인중개사 자격이나 중개행위 권한을 주지 않습니다. 실제 업무 범위는 관계 법령과 사무소 대표의 지시를 따릅니다.",
    check: "위 내용을 확인했습니다.",
  },
  approve: {
    title: "직원 승인 안내",
    body: "승인하면 이 직원은 사무소의 고객·매물 정보를 이용할 수 있고 사무소 등록 정보도 볼 수 있습니다. 직원의 자격, 고용 신고, 업무 범위를 관리할 책임은 사무소에 있으며 사이로는 이를 확인하지 않습니다.",
    check: "위 내용을 확인했습니다.",
  },
  roleChange: {
    title: "계정 역할 변경 안내",
    body: "사이로의 계정 역할이 대표와 직원 두 가지로 단순해졌습니다. 기존에 입력된 자격·고용 관련 기록은 삭제되지 않으며 대표만 볼 수 있습니다. 사이로의 계정 역할은 소프트웨어 이용 권한이며 법적 자격이나 중개행위 권한과 별개입니다.",
  },
} as const;

describe("법적 고지 문구와 코드", () => {
  it("문구 버전과 경로·항목 코드가 서버 시드와 같다", () => {
    expect(LEGAL_NOTICE_VERSION).toBe("2026-12-24.v1");
    expect(
      [
        SIGNUP_NOTICE,
        OFFICE_REGISTER_NOTICE,
        STAFF_REQUEST_NOTICE,
        INVITE_ACCEPT_NOTICE,
        STAFF_APPROVE_NOTICE,
        ROLE_CHANGE_NOTICE,
      ].map((notice) => [notice.path, notice.itemCode, notice.version]),
    ).toEqual([
      ["SIGNUP", "LN_SIGNUP_ROLE_SCOPE", "2026-12-24.v1"],
      ["OFFICE_REGISTER", "LN_OFFICE_OWNER_DUTY", "2026-12-24.v1"],
      ["STAFF_REQUEST", "LN_STAFF_ACCOUNT_SCOPE", "2026-12-24.v1"],
      ["INVITE_ACCEPT", "LN_STAFF_ACCOUNT_SCOPE", "2026-12-24.v1"],
      ["STAFF_APPROVE", "LN_APPROVE_RESPONSIBILITY", "2026-12-24.v1"],
      ["EXISTING_USER_NOTICE", "LN_ROLE_CHANGE_NOTICE", "2026-12-24.v1"],
    ]);
  });

  it("제목·본문·확인 문구가 확정안 원문과 글자까지 같다", () => {
    expect(SIGNUP_NOTICE).toMatchObject({
      title: COPY.signup.title,
      body: COPY.signup.body,
      checkLabel: COPY.signup.check,
    });
    expect(OFFICE_REGISTER_NOTICE).toMatchObject({
      title: COPY.office.title,
      body: COPY.office.body,
      checkLabel: COPY.office.check,
    });
    for (const notice of [STAFF_REQUEST_NOTICE, INVITE_ACCEPT_NOTICE]) {
      expect(notice).toMatchObject({
        title: COPY.staff.title,
        body: COPY.staff.body,
        checkLabel: COPY.staff.check,
      });
    }
    expect(STAFF_APPROVE_NOTICE).toMatchObject({
      title: COPY.approve.title,
      body: COPY.approve.body,
      checkLabel: COPY.approve.check,
    });
    expect(ROLE_CHANGE_NOTICE).toMatchObject({
      title: COPY.roleChange.title,
      body: COPY.roleChange.body,
    });
    expect(ROLE_CHANGE_NOTICE.checkLabel).toBeUndefined();
  });
});

describe("고지 방식(모드)", () => {
  it("값이 없으면 확인 필수이고 SHOW_ONLY만 안내만 보인다", () => {
    expect(getLegalNoticeMode()).toBe(LEGAL_NOTICE_MODE.CONFIRM_REQUIRED);
    vi.stubEnv("NEXT_PUBLIC_LEGAL_NOTICE_MODE", "SHOW_ONLY");
    expect(getLegalNoticeMode()).toBe(LEGAL_NOTICE_MODE.SHOW_ONLY);
  });

  it("알 수 없는 값은 확인 필수로 읽는다", () => {
    for (const value of ["", "show_only", "OFF", "SHOW-ONLY", "false"]) {
      vi.stubEnv("NEXT_PUBLIC_LEGAL_NOTICE_MODE", value);
      expect(getLegalNoticeMode()).toBe(LEGAL_NOTICE_MODE.CONFIRM_REQUIRED);
    }
  });
});

describe("확인 기록 포트(실제 구현)", () => {
  it("아직 서버에 연결되지 않아 저장하지 않았다고 알린다", async () => {
    const actual = await vi.importActual<typeof PortModule>("./confirmation-port");
    await expect(
      actual.recordLegalNoticeConfirmation({
        path: "SIGNUP",
        itemCode: "LN_SIGNUP_ROLE_SCOPE",
        version: LEGAL_NOTICE_VERSION,
      }),
    ).resolves.toEqual({ recorded: false, reason: "NOT_CONNECTED" });
  });
});

describe("LegalNoticeBox", () => {
  it("제목·본문을 원문 그대로 그리고 체크박스는 해제된 채 시작한다", () => {
    const onChange = vi.fn();
    render(
      <LegalNoticeBox
        notice={SIGNUP_NOTICE}
        mode={LEGAL_NOTICE_MODE.CONFIRM_REQUIRED}
        confirmed={false}
        onConfirmedChange={onChange}
      />,
    );
    const group = screen.getByRole("group", { name: COPY.signup.title });
    expect(group.textContent).toBe(`${COPY.signup.title}${COPY.signup.body}${COPY.signup.check}`);
    expect(group.getAttribute("aria-describedby")).not.toBeNull();
    const checkbox = screen.getByRole("checkbox", { name: COPY.signup.check }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(checkbox.getAttribute("aria-describedby")).toBe(group.getAttribute("aria-describedby"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("체크박스를 누르면 확인 값을 올린다", async () => {
    const onChange = vi.fn();
    render(
      <LegalNoticeBox
        notice={OFFICE_REGISTER_NOTICE}
        mode={LEGAL_NOTICE_MODE.CONFIRM_REQUIRED}
        confirmed={false}
        onConfirmedChange={onChange}
      />,
    );
    await userEvent.click(screen.getByRole("checkbox", { name: COPY.office.check }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("SHOW_ONLY에서는 안내만 보이고 체크박스가 없다", () => {
    render(
      <LegalNoticeBox
        notice={SIGNUP_NOTICE}
        mode={LEGAL_NOTICE_MODE.SHOW_ONLY}
        confirmed={false}
        onConfirmedChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("group", { name: COPY.signup.title }).textContent).toBe(
      `${COPY.signup.title}${COPY.signup.body}`,
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("useLegalNoticeGate", () => {
  it("확인 필수 모드는 확인 전에는 진행할 수 없고 확인 뒤에는 진행하며 포트를 한 번 부른다", async () => {
    port.record.mockResolvedValue({ recorded: false, reason: "NOT_CONNECTED" });
    const { result } = renderHook(() =>
      useLegalNoticeGate(SIGNUP_NOTICE, LEGAL_NOTICE_MODE.CONFIRM_REQUIRED),
    );
    expect(result.current.confirmed).toBe(false);
    expect(result.current.canProceed).toBe(false);
    await expect(result.current.recordConfirmation()).rejects.toThrow();
    expect(port.record).not.toHaveBeenCalled();

    act(() => result.current.boxProps.onConfirmedChange(true));
    expect(result.current.canProceed).toBe(true);
    await result.current.recordConfirmation();
    expect(port.record).toHaveBeenCalledExactlyOnceWith(SIGNUP_NOTICE);

    act(() => result.current.boxProps.onConfirmedChange(false));
    expect(result.current.canProceed).toBe(false);
  });

  it("SHOW_ONLY는 확인 없이 진행하고 포트를 부르지 않는다", async () => {
    const { result } = renderHook(() =>
      useLegalNoticeGate(SIGNUP_NOTICE, LEGAL_NOTICE_MODE.SHOW_ONLY),
    );
    expect(result.current.confirmed).toBe(false);
    expect(result.current.canProceed).toBe(true);
    await result.current.recordConfirmation();
    expect(port.record).not.toHaveBeenCalled();
  });
});

describe("RoleChangeNoticeDialog(⑥ 구조만, 화면에는 연결하지 않음)", () => {
  it("닫혀 있으면 아무것도 그리지 않는다", () => {
    render(<RoleChangeNoticeDialog isOpen={false} onConfirmed={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("제목·본문을 원문 그대로 보이고 체크박스 없이 확인 버튼만 둔다", async () => {
    port.record.mockResolvedValue({ recorded: false, reason: "NOT_CONNECTED" });
    const onConfirmed = vi.fn();
    render(<RoleChangeNoticeDialog isOpen onConfirmed={onConfirmed} />);
    const dialog = screen.getByRole("dialog", { name: COPY.roleChange.title });
    expect(dialog.textContent).toBe(`${COPY.roleChange.title}${COPY.roleChange.body}확인`);
    expect(screen.queryByRole("checkbox")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "확인" }));
    expect(port.record).toHaveBeenCalledExactlyOnceWith(ROLE_CHANGE_NOTICE);
    expect(onConfirmed).toHaveBeenCalledOnce();
  });

  it("SHOW_ONLY에서는 확인 기록을 남기지 않고 안내만 닫는다", async () => {
    const onConfirmed = vi.fn();
    render(
      <RoleChangeNoticeDialog
        isOpen
        onConfirmed={onConfirmed}
        modeOverride={LEGAL_NOTICE_MODE.SHOW_ONLY}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "확인" }));
    expect(port.record).not.toHaveBeenCalled();
    expect(onConfirmed).toHaveBeenCalledOnce();
  });

  it("확인을 저장하지 못하면 닫지 않고 알린다", async () => {
    port.record.mockRejectedValue(new Error("fail"));
    const onConfirmed = vi.fn();
    render(<RoleChangeNoticeDialog isOpen onConfirmed={onConfirmed} />);
    await userEvent.click(screen.getByRole("button", { name: "확인" }));
    expect((await screen.findByRole("alert")).textContent).toContain("확인을 처리하지 못했습니다");
    expect(onConfirmed).not.toHaveBeenCalled();
  });
});
