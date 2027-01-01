// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { act } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import { errorResponse } from "@/mocks/error-responses";
import { mockLegalNoticeCatalogItems, mockLegalNoticeHash } from "@/mocks/handlers/legal-notices";
import { resetMockLegalNotices, setMockLegalNoticePending } from "@/mocks/handlers/legal-notices";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import { legalNoticeQueryKeys, resolveCatalogNotice } from "./catalog";
import { PRODUCTION_CATALOG_SNAPSHOT } from "./catalog.snapshot";
import type { LegalNoticeCatalog } from "./catalog";
import {
  confirmExistingUserNotice,
  toConfirmationInput,
  withLegalNotice,
} from "./confirmation-port";
import { LegalNoticeBox } from "./legal-notice-box";
import { RoleChangeNoticeDialog, RoleChangeNoticeHost } from "./role-change-notice-dialog";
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

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterAll(() => stopServer());
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockLegalNotices();
  vi.unstubAllEnvs();
});

function wrapper({ children }: { children: ReactNode }) {
  const client = createQueryClientForTest();
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

let currentClient = createQueryClient();
function createQueryClientForTest() {
  return currentClient;
}
function freshClient() {
  currentClient = createQueryClient();
  return currentClient;
}

async function catalogJson() {
  return { items: await mockLegalNoticeCatalogItems() };
}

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

describe("서버 연동 값", () => {
  it("카탈로그 항목에서 항목 코드·버전·내용 해시를 그대로 옮긴다", async () => {
    const items = await mockLegalNoticeCatalogItems();
    const signup = items.find((item) => item.routeCode === "SIGNUP");
    expect(signup && toConfirmationInput(signup)).toEqual({
      itemCode: "LN_SIGNUP_ROLE_SCOPE",
      version: "2026-12-24.v1",
      contentHash: signup?.contentHash,
    });
    expect(signup?.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("해시는 제목·본문·확인 문구를 U+001F로 이어 붙인 SHA-256이다(서버와 같은 방식)", async () => {
    expect(await mockLegalNoticeHash("가", "나", "다")).toBe(
      await mockLegalNoticeHash("가", "나", "다"),
    );
    expect(await mockLegalNoticeHash("가", "나", "다")).not.toBe(
      await mockLegalNoticeHash("가나", "", "다"),
    );
  });

  it("요청 본문에는 확인 값이 있을 때만 legalNoticeConfirmation을 싣는다", () => {
    const confirmation = { itemCode: "A", version: "v", contentHash: "h" };
    expect(withLegalNotice({ x: 1 }, confirmation)).toEqual({
      x: 1,
      legalNoticeConfirmation: confirmation,
    });
    expect(withLegalNotice({ x: 1 }, undefined)).toEqual({ x: 1 });
  });

  it("⑥ 단독 확인은 routeCode와 카탈로그 값을 그대로 보낸다", async () => {
    let body: unknown;
    server.use(
      http.post("/api/legal-notices/confirmations", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({
          routeCode: "EXISTING_USER_NOTICE",
          itemCode: "LN_ROLE_CHANGE_NOTICE",
          version: "2026-12-24.v1",
          contentHash: "h",
          officeId: null,
          confirmationKind: "INITIAL",
          confirmedAt: "2026-12-24T10:00:00+09:00",
          alreadyConfirmed: false,
        });
      }),
    );
    await confirmExistingUserNotice({
      itemCode: "LN_ROLE_CHANGE_NOTICE",
      version: "2026-12-24.v1",
      contentHash: "h",
    });
    expect(body).toEqual({
      routeCode: "EXISTING_USER_NOTICE",
      itemCode: "LN_ROLE_CHANGE_NOTICE",
      version: "2026-12-24.v1",
      contentHash: "h",
    });
  });
});

describe("운영 카탈로그 사본과 DOCS 확정본", () => {
  const LOCAL = [
    SIGNUP_NOTICE,
    OFFICE_REGISTER_NOTICE,
    STAFF_REQUEST_NOTICE,
    INVITE_ACCEPT_NOTICE,
    STAFF_APPROVE_NOTICE,
    ROLE_CHANGE_NOTICE,
  ];

  it("경로·항목 코드·버전·제목·본문·확인 문구가 notices.ts와 글자까지 같다", () => {
    expect(PRODUCTION_CATALOG_SNAPSHOT.items.map((item) => item.routeCode)).toEqual(
      LOCAL.map((notice) => notice.path),
    );
    for (const notice of LOCAL) {
      const item = PRODUCTION_CATALOG_SNAPSHOT.items.find(
        (candidate) => candidate.routeCode === notice.path,
      );
      expect(item, notice.path).toMatchObject({
        itemCode: notice.itemCode,
        version: notice.version,
        title: notice.title,
        body: notice.body,
        confirmText: notice.checkLabel ?? "확인",
        confirmationMethod: notice.checkLabel ? "CHECKBOX" : "BUTTON",
      });
    }
  });

  it("내용 해시는 제목·본문·확인 문구에서 나온 SHA-256이고 모의 카탈로그와 같다", async () => {
    const mock = await mockLegalNoticeCatalogItems();
    for (const item of PRODUCTION_CATALOG_SNAPSHOT.items) {
      expect(
        await mockLegalNoticeHash(item.title, item.body, item.confirmText),
        item.routeCode,
      ).toBe(item.contentHash);
      expect(mock.find((candidate) => candidate.routeCode === item.routeCode)).toEqual(item);
    }
  });

  it("운영 카탈로그 사본은 화면에 그대로 쓸 수 있다", () => {
    for (const notice of LOCAL) {
      expect(
        resolveCatalogNotice(notice, {
          items: PRODUCTION_CATALOG_SNAPSHOT.items.map((item) => ({ ...item })),
        }).kind,
        notice.path,
      ).toBe("ready");
    }
  });
});

describe("카탈로그와 DOCS 확정본 대조", () => {
  async function catalog(): Promise<LegalNoticeCatalog> {
    return catalogJson();
  }

  it("같은 버전·같은 문구이면 서버 카탈로그 항목을 쓴다", async () => {
    const resolved = resolveCatalogNotice(SIGNUP_NOTICE, await catalog());
    expect(resolved.kind).toBe("ready");
    if (resolved.kind === "ready") {
      expect(resolved.notice.checkLabel).toBe(COPY.signup.check);
      expect(resolved.item.contentHash).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("같은 버전인데 본문이 다르면 쓰지 않는다", async () => {
    const data = await catalog();
    const changed = {
      items: data.items.map((item) =>
        item.routeCode === "SIGNUP" ? { ...item, body: `${item.body} 추가` } : item,
      ),
    };
    expect(resolveCatalogNotice(SIGNUP_NOTICE, changed).kind).toBe("mismatch");
  });

  it("같은 버전인데 확인 문구가 다르면 쓰지 않는다", async () => {
    const data = await catalog();
    const changed = {
      items: data.items.map((item) =>
        item.routeCode === "OFFICE_REGISTER" ? { ...item, confirmText: "확인" } : item,
      ),
    };
    expect(resolveCatalogNotice(OFFICE_REGISTER_NOTICE, changed).kind).toBe("mismatch");
  });

  it("서버 버전이 더 새로우면 서버 문구를 그대로 쓴다", async () => {
    const data = await catalog();
    const newer = {
      items: data.items.map((item) =>
        item.routeCode === "SIGNUP"
          ? {
              ...item,
              version: "2027-01-01.v2",
              body: "새 문구입니다.",
              contentHash: "a".repeat(64),
            }
          : item,
      ),
    };
    const resolved = resolveCatalogNotice(SIGNUP_NOTICE, newer);
    expect(resolved.kind).toBe("ready");
    if (resolved.kind === "ready") {
      expect(resolved.notice.body).toBe("새 문구입니다.");
      expect(resolved.notice.version).toBe("2027-01-01.v2");
    }
  });

  it("경로 항목이 없거나 항목 코드·해시 형식이 이상하면 쓰지 않는다", async () => {
    const data = await catalog();
    expect(resolveCatalogNotice(SIGNUP_NOTICE, { items: [] }).kind).toBe("mismatch");
    expect(resolveCatalogNotice(SIGNUP_NOTICE, undefined).kind).toBe("mismatch");
    const wrongCode = {
      items: data.items.map((item) =>
        item.routeCode === "SIGNUP" ? { ...item, itemCode: "OTHER" } : item,
      ),
    };
    expect(resolveCatalogNotice(SIGNUP_NOTICE, wrongCode).kind).toBe("mismatch");
    const badHash = {
      items: data.items.map((item) =>
        item.routeCode === "SIGNUP" ? { ...item, contentHash: "XYZ" } : item,
      ),
    };
    expect(resolveCatalogNotice(SIGNUP_NOTICE, badHash).kind).toBe("mismatch");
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

  it("문구를 받지 못한 상태에서는 체크박스를 비활성으로 두고 안내와 다시 시도를 보인다", async () => {
    const onRetry = vi.fn();
    render(
      <LegalNoticeBox
        notice={SIGNUP_NOTICE}
        mode={LEGAL_NOTICE_MODE.CONFIRM_REQUIRED}
        confirmed={false}
        onConfirmedChange={vi.fn()}
        state="error"
        failureCopy="안내 문구를 불러오지 못했습니다."
        onRetry={onRetry}
      />,
    );
    expect(
      (screen.getByRole("checkbox", { name: COPY.signup.check }) as HTMLInputElement).disabled,
    ).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe("안내 문구를 불러오지 못했습니다.");
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

describe("useLegalNoticeGate", () => {
  function renderGate(
    notice = SIGNUP_NOTICE,
    mode: (typeof LEGAL_NOTICE_MODE)[keyof typeof LEGAL_NOTICE_MODE] = LEGAL_NOTICE_MODE.CONFIRM_REQUIRED,
  ) {
    freshClient();
    return renderHook(() => useLegalNoticeGate(notice, mode), { wrapper });
  }

  it("카탈로그를 받기 전에는 확인할 수 없고, 받은 뒤 확인하면 서버 값 그대로 확인 값을 만든다", async () => {
    const { result } = renderGate();
    expect(result.current.state).toBe("loading");
    expect(result.current.canProceed).toBe(false);
    await waitFor(() => expect(result.current.state).toBe("ready"));
    expect(result.current.confirmed).toBe(false);
    expect(() => result.current.requireConfirmation()).toThrow();

    act(() => result.current.boxProps.onConfirmedChange(true));
    const items = await mockLegalNoticeCatalogItems();
    const signup = items.find((item) => item.routeCode === "SIGNUP");
    expect(result.current.canProceed).toBe(true);
    expect(result.current.requireConfirmation()).toEqual({
      itemCode: "LN_SIGNUP_ROLE_SCOPE",
      version: "2026-12-24.v1",
      contentHash: signup?.contentHash,
    });

    act(() => result.current.boxProps.onConfirmedChange(false));
    expect(result.current.canProceed).toBe(false);
  });

  it("카탈로그 조회에 실패하면 오류 상태로 막고 다시 시도하면 받아 온다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        calls += 1;
        if (calls === 1) return errorResponse(500, "INTERNAL_ERROR", "서버 오류");
        return HttpResponse.json(await catalogJson());
      }),
    );
    const { result } = renderGate();
    await waitFor(() => expect(result.current.state).toBe("error"));
    expect(result.current.canProceed).toBe(false);
    expect(result.current.boxProps.failureCopy).toContain("안내 문구를 불러오지 못했습니다.");
    act(() => result.current.boxProps.onRetry());
    await waitFor(() => expect(result.current.state).toBe("ready"));
    expect(calls).toBe(2);
  });

  it("같은 버전인데 서버 문구가 DOCS 확정본과 다르면 확인을 막는다", async () => {
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        const data = await catalogJson();
        return HttpResponse.json({
          items: data.items.map((item) =>
            item.routeCode === "SIGNUP" ? { ...item, body: "다른 문구" } : item,
          ),
        });
      }),
    );
    const { result } = renderGate();
    await waitFor(() => expect(result.current.state).toBe("mismatch"));
    expect(result.current.canProceed).toBe(false);
    expect(result.current.boxProps.notice.body).toBe(COPY.signup.body);
  });

  it("서버가 문구가 바뀌었다고(409 LEGAL_NOTICE_STALE) 하면 확인을 풀고 카탈로그를 다시 받는다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        calls += 1;
        return HttpResponse.json(await catalogJson());
      }),
    );
    const { result } = renderGate();
    await waitFor(() => expect(result.current.state).toBe("ready"));
    act(() => result.current.boxProps.onConfirmedChange(true));
    expect(result.current.canProceed).toBe(true);

    let handled = false;
    act(() => {
      handled = result.current.onSubmitError(
        new ApiError(409, { code: "LEGAL_NOTICE_STALE", message: "stale" }),
      );
    });
    expect(handled).toBe(true);
    expect(result.current.confirmed).toBe(false);
    await waitFor(() => expect(calls).toBe(2));
    await waitFor(() => expect(result.current.state).toBe("ready"));
    expect(result.current.canProceed).toBe(false);
    expect(result.current.boxProps.staleNotice).toBe(true);
    // 다른 오류는 건드리지 않는다.
    expect(
      result.current.onSubmitError(new ApiError(500, { code: "INTERNAL_ERROR", message: "x" })),
    ).toBe(false);
  });

  it("서버가 확인 값이 없다(400 legalNoticeConfirmation REQUIRED)고 하면 확인 체크를 그대로 두고 처리했다고 알린다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        calls += 1;
        return HttpResponse.json(await catalogJson());
      }),
    );
    const { result } = renderGate();
    await waitFor(() => expect(result.current.state).toBe("ready"));
    act(() => result.current.boxProps.onConfirmedChange(true));
    let handled = false;
    act(() => {
      handled = result.current.onSubmitError(
        new ApiError(400, {
          code: "INVALID_REQUEST",
          message: "x",
          fieldErrors: [{ field: "legalNoticeConfirmation", code: "REQUIRED", message: "x" }],
        }),
      );
    });
    expect(handled).toBe(true);
    expect(result.current.confirmed).toBe(true);
    expect(result.current.boxProps.staleNotice).toBe(false);
    expect(calls).toBe(1);
  });

  it("서버가 항목 코드가 다르다(400 itemCode INVALID_VALUE)고 하면 확인을 풀고 카탈로그를 다시 받는다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        calls += 1;
        return HttpResponse.json(await catalogJson());
      }),
    );
    const { result } = renderGate();
    await waitFor(() => expect(result.current.state).toBe("ready"));
    act(() => result.current.boxProps.onConfirmedChange(true));
    let handled = false;
    act(() => {
      handled = result.current.onSubmitError(
        new ApiError(400, {
          code: "INVALID_REQUEST",
          message: "x",
          fieldErrors: [{ field: "itemCode", code: "INVALID_VALUE", message: "x" }],
        }),
      );
    });
    expect(handled).toBe(true);
    expect(result.current.confirmed).toBe(false);
    await waitFor(() => expect(calls).toBe(2));
    await waitFor(() => expect(result.current.state).toBe("ready"));
    // 문구가 바뀐 것이 아니므로 "문구가 바뀌었습니다" 안내는 켜지 않는다.
    expect(result.current.boxProps.staleNotice).toBe(false);
    // 다른 필드의 400은 건드리지 않는다.
    expect(
      result.current.onSubmitError(
        new ApiError(400, {
          code: "INVALID_REQUEST",
          message: "x",
          fieldErrors: [{ field: "title", code: "REQUIRED", message: "x" }],
        }),
      ),
    ).toBe(false);
  });

  it("SHOW_ONLY는 카탈로그를 부르지 않고 확인 없이 진행하며 확인 값을 싣지 않는다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        calls += 1;
        return HttpResponse.json(await catalogJson());
      }),
    );
    const { result } = renderGate(SIGNUP_NOTICE, LEGAL_NOTICE_MODE.SHOW_ONLY);
    expect(result.current.confirmed).toBe(false);
    expect(result.current.canProceed).toBe(true);
    expect(result.current.requireConfirmation()).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls).toBe(0);
  });
});

describe("RoleChangeNoticeDialog(⑥)", () => {
  function renderDialog(props: Parameters<typeof RoleChangeNoticeDialog>[0]) {
    return render(
      <QueryClientProvider client={freshClient()}>
        <RoleChangeNoticeDialog {...props} />
      </QueryClientProvider>,
    );
  }

  it("닫혀 있으면 아무것도 그리지 않는다", () => {
    renderDialog({ isOpen: false, onConfirmed: vi.fn() });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("제목·본문을 원문 그대로 보이고 체크박스 없이 확인 버튼 하나로 서버에 기록한다", async () => {
    let body: unknown;
    server.use(
      http.post("/api/legal-notices/confirmations", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({
          routeCode: "EXISTING_USER_NOTICE",
          itemCode: "LN_ROLE_CHANGE_NOTICE",
          version: "2026-12-24.v1",
          contentHash: "h",
          officeId: null,
          confirmationKind: "INITIAL",
          confirmedAt: "2026-12-24T10:00:00+09:00",
          alreadyConfirmed: false,
        });
      }),
    );
    const onConfirmed = vi.fn();
    renderDialog({ isOpen: true, onConfirmed });
    const dialog = screen.getByRole("dialog", { name: COPY.roleChange.title });
    const button = screen.getByRole("button", { name: "확인" }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    // 본문이 길면 모달이 스크롤 안내를 덧붙일 수 있으므로 제목·본문은 앞부분, 확인 버튼은 끝부분으로 확인한다.
    expect(dialog.textContent?.startsWith(`${COPY.roleChange.title}${COPY.roleChange.body}`)).toBe(
      true,
    );
    expect(dialog.textContent?.endsWith("확인")).toBe(true);
    expect(screen.queryByRole("checkbox")).toBeNull();
    await userEvent.click(button);
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
    const items = await mockLegalNoticeCatalogItems();
    expect(body).toEqual({
      routeCode: "EXISTING_USER_NOTICE",
      itemCode: "LN_ROLE_CHANGE_NOTICE",
      version: "2026-12-24.v1",
      contentHash: items.find((item) => item.routeCode === "EXISTING_USER_NOTICE")?.contentHash,
    });
  });

  it("카탈로그를 받기 전에는 확인 버튼이 비활성이다", () => {
    server.use(http.get("/api/legal-notices/catalog", () => new Promise(() => undefined)));
    renderDialog({ isOpen: true, onConfirmed: vi.fn() });
    expect((screen.getByRole("button", { name: "확인" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("서버가 대상이 아니라고(NOT_APPLICABLE) 하면 이미 처리된 것으로 보고 닫는다", async () => {
    server.use(
      http.post("/api/legal-notices/confirmations", () =>
        errorResponse(400, "INVALID_REQUEST", "대상이 아닙니다.", {
          fieldErrors: [{ field: "routeCode", code: "NOT_APPLICABLE", message: "대상 아님" }],
        }),
      ),
    );
    const onConfirmed = vi.fn();
    renderDialog({ isOpen: true, onConfirmed });
    const button = screen.getByRole("button", { name: "확인" }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await userEvent.click(button);
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
  });

  it("문구가 바뀌었다고(409) 하면 닫지 않고 안내하며 카탈로그를 다시 받는다", async () => {
    let catalogCalls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        catalogCalls += 1;
        return HttpResponse.json(await catalogJson());
      }),
      http.post("/api/legal-notices/confirmations", () =>
        errorResponse(409, "LEGAL_NOTICE_STALE", "stale"),
      ),
    );
    const onConfirmed = vi.fn();
    renderDialog({ isOpen: true, onConfirmed });
    const button = screen.getByRole("button", { name: "확인" }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await userEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toContain("안내 문구가 바뀌었습니다");
    expect(onConfirmed).not.toHaveBeenCalled();
    await waitFor(() => expect(catalogCalls).toBe(2));
  });

  it("확인을 저장하지 못하면 닫지 않고 알린다", async () => {
    server.use(
      http.post("/api/legal-notices/confirmations", () =>
        errorResponse(500, "INTERNAL_ERROR", "fail"),
      ),
    );
    const onConfirmed = vi.fn();
    renderDialog({ isOpen: true, onConfirmed });
    const button = screen.getByRole("button", { name: "확인" }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await userEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).not.toBe("");
    expect(onConfirmed).not.toHaveBeenCalled();
  });

  it("SHOW_ONLY에서는 서버를 부르지 않고 안내만 닫는다", async () => {
    let posts = 0;
    server.use(
      http.post("/api/legal-notices/confirmations", () => {
        posts += 1;
        return errorResponse(500, "INTERNAL_ERROR", "fail");
      }),
    );
    const onConfirmed = vi.fn();
    renderDialog({ isOpen: true, onConfirmed, modeOverride: LEGAL_NOTICE_MODE.SHOW_ONLY });
    await userEvent.click(screen.getByRole("button", { name: "확인" }));
    expect(posts).toBe(0);
    expect(onConfirmed).toHaveBeenCalledOnce();
  });
});

describe("RoleChangeNoticeHost(⑥ 연결)", () => {
  function renderHost() {
    return render(
      <QueryClientProvider client={freshClient()}>
        <RoleChangeNoticeHost />
      </QueryClientProvider>,
    );
  }

  it("서버가 대상이 아니라고 하면 안내를 열지 않는다", async () => {
    renderHost();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("서버가 대상이라고 하면 로그인 뒤 안내를 열고 확인하면 닫는다", async () => {
    setMockLegalNoticePending(true);
    renderHost();
    const dialog = await screen.findByRole("dialog", { name: COPY.roleChange.title });
    const button = screen.getByRole("button", { name: "확인" }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await userEvent.click(button);
    await waitFor(() => expect(dialog.isConnected).toBe(false));
  });

  it("확인을 보낸 뒤 로그인이 바뀌면 늦은 응답으로 새 계정의 안내를 닫지 않는다", async () => {
    setMockLegalNoticePending(true);
    const gate = Promise.withResolvers<void>();
    const sent = vi.fn();
    server.use(
      http.post("/api/legal-notices/confirmations", async () => {
        sent();
        await gate.promise;
        return undefined;
      }),
    );
    renderHost();
    const client = currentClient;
    const dialog = await screen.findByRole("dialog", { name: COPY.roleChange.title });
    const button = screen.getByRole("button", { name: "확인" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    await userEvent.click(button);
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    act(() => forgetConfirmedSessionPrincipalInTab("member"));
    gate.resolve();
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(dialog.isConnected).toBe(true);
    expect(client.getQueryData(legalNoticeQueryKeys.status)).toMatchObject({
      legalNoticePending: true,
    });
  });

  it("안내 문구를 받지 못하면 화면을 막지 않는다", async () => {
    setMockLegalNoticePending(true);
    server.use(
      http.get("/api/legal-notices/catalog", () => errorResponse(500, "INTERNAL_ERROR", "fail")),
    );
    renderHost();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("상태를 받지 못해도 화면을 막지 않는다", async () => {
    server.use(
      http.get("/api/legal-notices/status", () => errorResponse(500, "INTERNAL_ERROR", "fail")),
    );
    renderHost();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("캐시와 재조회 실패의 우선순위(fail closed)", () => {
  function renderGate(notice = SIGNUP_NOTICE) {
    freshClient();
    return renderHook(() => useLegalNoticeGate(notice, LEGAL_NOTICE_MODE.CONFIRM_REQUIRED), {
      wrapper,
    });
  }

  it("서버가 문구가 바뀌었다고 한 뒤 재조회가 실패하면 캐시된 이전 문구로 다시 확인할 수 없고 다시 시도하면 풀린다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        calls += 1;
        if (calls === 2) return errorResponse(500, "INTERNAL_ERROR", "서버 오류");
        return HttpResponse.json(await catalogJson());
      }),
    );
    const { result } = renderGate();
    await waitFor(() => expect(result.current.state).toBe("ready"));
    act(() => result.current.boxProps.onConfirmedChange(true));
    expect(result.current.canProceed).toBe(true);

    act(() => {
      result.current.onSubmitError(new ApiError(409, { code: "LEGAL_NOTICE_STALE", message: "x" }));
    });
    await waitFor(() => expect(result.current.state).toBe("error"));
    // 캐시에는 이전 카탈로그가 남아 있지만 확인·제출은 막힌다.
    expect(result.current.canProceed).toBe(false);
    act(() => result.current.boxProps.onConfirmedChange(true));
    expect(result.current.canProceed).toBe(false);
    expect(() => result.current.requireConfirmation()).toThrow();
    expect(result.current.boxProps.failureCopy).toContain("안내 문구를 불러오지 못했습니다.");

    act(() => result.current.boxProps.onRetry());
    await waitFor(() => expect(result.current.state).toBe("ready"));
    expect(result.current.canProceed).toBe(false);
    act(() => result.current.boxProps.onConfirmedChange(true));
    expect(result.current.canProceed).toBe(true);
  });

  it("무효 처리된 뒤 다시 받는 동안에는 캐시된 문구를 믿지 않는다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        calls += 1;
        if (calls >= 2) return new Promise<never>(() => undefined);
        return HttpResponse.json(await catalogJson());
      }),
    );
    const { result } = renderGate();
    await waitFor(() => expect(result.current.state).toBe("ready"));
    act(() => result.current.boxProps.onConfirmedChange(true));
    act(() => {
      result.current.onSubmitError(new ApiError(409, { code: "LEGAL_NOTICE_STALE", message: "x" }));
    });
    await waitFor(() => expect(result.current.state).toBe("loading"));
    expect(result.current.canProceed).toBe(false);
  });

  it("무효 처리된 캐시가 남은 채 화면을 다시 열어도 재조회가 실패하면 확인할 수 없다(⑤ 재개방)", async () => {
    const client = freshClient();
    const wrapperWithClient = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const first = renderHook(() => useLegalNoticeGate(STAFF_APPROVE_NOTICE), {
      wrapper: wrapperWithClient,
    });
    await waitFor(() => expect(first.result.current.state).toBe("ready"));
    first.unmount();
    // 대화상자가 닫힌 동안 서버가 문구가 바뀌었다고 답해 카탈로그를 무효 처리했다.
    await act(async () => {
      await client.invalidateQueries({ queryKey: legalNoticeQueryKeys.catalog });
    });
    server.use(
      http.get("/api/legal-notices/catalog", () => errorResponse(500, "INTERNAL_ERROR", "fail")),
    );
    const second = renderHook(() => useLegalNoticeGate(STAFF_APPROVE_NOTICE), {
      wrapper: wrapperWithClient,
    });
    await waitFor(() => expect(second.result.current.state).toBe("error"));
    expect(second.result.current.canProceed).toBe(false);
    act(() => second.result.current.boxProps.onConfirmedChange(true));
    expect(second.result.current.canProceed).toBe(false);
  });
});

describe("확인 방식과 확인 문구 대조", () => {
  it("체크박스 경로인데 서버가 BUTTON이면 쓰지 않는다", async () => {
    const data = await catalogJson();
    const changed = {
      items: data.items.map((item) =>
        item.routeCode === "SIGNUP" ? { ...item, confirmationMethod: "BUTTON" } : item,
      ),
    };
    expect(resolveCatalogNotice(SIGNUP_NOTICE, changed).kind).toBe("mismatch");
  });

  it("버튼 경로(⑥)인데 서버가 CHECKBOX이면 쓰지 않는다", async () => {
    const data = await catalogJson();
    const changed = {
      items: data.items.map((item) =>
        item.routeCode === "EXISTING_USER_NOTICE"
          ? { ...item, confirmationMethod: "CHECKBOX" }
          : item,
      ),
    };
    expect(resolveCatalogNotice(ROLE_CHANGE_NOTICE, changed).kind).toBe("mismatch");
  });

  it("⑥의 확인 버튼 문구가 확정본(확인)과 다르면 같은 버전에서는 쓰지 않는다", async () => {
    const data = await catalogJson();
    const changed = {
      items: data.items.map((item) =>
        item.routeCode === "EXISTING_USER_NOTICE" ? { ...item, confirmText: "동의" } : item,
      ),
    };
    expect(resolveCatalogNotice(ROLE_CHANGE_NOTICE, changed).kind).toBe("mismatch");
  });
});

describe("⑥ 재조회 실패와 나중에 다시 확인", () => {
  function renderDialogWith(
    client = freshClient(),
    props: Partial<Parameters<typeof RoleChangeNoticeDialog>[0]> = {},
  ) {
    return render(
      <QueryClientProvider client={client}>
        <RoleChangeNoticeDialog isOpen onConfirmed={vi.fn()} {...props} />
      </QueryClientProvider>,
    );
  }

  it("항목 코드가 다르다는 400(itemCode INVALID_VALUE)이면 안내 문구를 보이고 카탈로그를 다시 받는다", async () => {
    let catalogCalls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        catalogCalls += 1;
        return HttpResponse.json(await catalogJson());
      }),
      http.post("/api/legal-notices/confirmations", () =>
        errorResponse(400, "INVALID_REQUEST", "검증 실패", {
          fieldErrors: [{ field: "itemCode", code: "INVALID_VALUE", message: "검증 실패" }],
        }),
      ),
    );
    const onConfirmed = vi.fn();
    renderDialogWith(freshClient(), { onConfirmed });
    const button = screen.getByRole("button", { name: "확인" }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await userEvent.click(button);
    expect(
      await screen.findByText("화면이 오래되었을 수 있습니다. 새로고침한 뒤 다시 시도해 주세요."),
    ).toBeTruthy();
    await waitFor(() => expect(catalogCalls).toBe(2));
    expect(onConfirmed).not.toHaveBeenCalled();
  });

  it("문구가 바뀌었다는 409 뒤 재조회가 실패하면 이전 문구로 확인할 수 없고 다시 시도·나중에 다시 확인이 나온다", async () => {
    let catalogCalls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        catalogCalls += 1;
        if (catalogCalls >= 2) return errorResponse(500, "INTERNAL_ERROR", "fail");
        return HttpResponse.json(await catalogJson());
      }),
      http.post("/api/legal-notices/confirmations", () =>
        errorResponse(409, "LEGAL_NOTICE_STALE", "stale"),
      ),
    );
    const onConfirmed = vi.fn();
    const onLater = vi.fn();
    renderDialogWith(freshClient(), { onConfirmed, onLater });
    const button = screen.getByRole("button", { name: "확인" }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    expect(screen.queryByRole("button", { name: "나중에 다시 확인" })).toBeNull();
    await userEvent.click(button);
    await waitFor(() => expect(catalogCalls).toBe(2));
    await screen.findByRole("button", { name: "다시 시도" });
    expect((screen.getByRole("button", { name: "확인" }) as HTMLButtonElement).disabled).toBe(true);
    expect(onConfirmed).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "나중에 다시 확인" }));
    expect(onLater).toHaveBeenCalledOnce();
    expect(onConfirmed).not.toHaveBeenCalled();
  });

  it("호스트는 나중에 다시 확인을 누르면 기록 없이 닫고, 처음부터 문구를 받지 못하면 열지 않는다", async () => {
    setMockLegalNoticePending(true);
    let posts = 0;
    let catalogCalls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        catalogCalls += 1;
        return HttpResponse.json(await catalogJson());
      }),
      http.post("/api/legal-notices/confirmations", () => {
        posts += 1;
        return errorResponse(409, "LEGAL_NOTICE_STALE", "stale");
      }),
    );
    render(
      <QueryClientProvider client={freshClient()}>
        <RoleChangeNoticeHost />
      </QueryClientProvider>,
    );
    const dialog = await screen.findByRole("dialog", { name: COPY.roleChange.title });
    const button = screen.getByRole("button", { name: "확인" }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    // 확인 처리에 실패하면 나중에 다시 확인할 수 있다.
    server.use(
      http.get("/api/legal-notices/catalog", () => errorResponse(500, "INTERNAL_ERROR", "fail")),
    );
    await userEvent.click(button);
    await userEvent.click(await screen.findByRole("button", { name: "나중에 다시 확인" }));
    await waitFor(() => expect(dialog.isConnected).toBe(false));
    expect(posts).toBe(1);
    expect(catalogCalls).toBeGreaterThanOrEqual(1);
  });

  it("호스트는 상태 조회가 실패하면 캐시에 남은 대상 표시로 열지 않는다", async () => {
    const client = freshClient();
    client.setQueryData(legalNoticeQueryKeys.status, {
      legalNoticePending: true,
      routes: [],
    });
    server.use(
      http.get("/api/legal-notices/status", () => errorResponse(500, "INTERNAL_ERROR", "fail")),
    );
    render(
      <QueryClientProvider client={client}>
        <RoleChangeNoticeHost />
      </QueryClientProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("⑥ 호스트의 열림 조건(신선도)", () => {
  it("처음 열 때는 카탈로그를 이번에 새로 받아야 한다 — 캐시만으로는 열지 않는다", async () => {
    setMockLegalNoticePending(true);
    const client = freshClient();
    client.setQueryData(legalNoticeQueryKeys.catalog, await catalogJson());
    let catalogCalls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", () => {
        catalogCalls += 1;
        return new Promise<never>(() => undefined);
      }),
    );
    render(
      <QueryClientProvider client={client}>
        <RoleChangeNoticeHost />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(catalogCalls).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("캐시에 문구가 있어도 이번 재조회가 실패하면 열지 않는다", async () => {
    setMockLegalNoticePending(true);
    const client = freshClient();
    client.setQueryData(legalNoticeQueryKeys.catalog, await catalogJson());
    server.use(
      http.get("/api/legal-notices/catalog", () => errorResponse(500, "INTERNAL_ERROR", "fail")),
    );
    render(
      <QueryClientProvider client={client}>
        <RoleChangeNoticeHost />
      </QueryClientProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("나중에 다시 확인으로 닫은 뒤 다시 들어오면 상태를 새로 받아 다시 연다", async () => {
    setMockLegalNoticePending(true);
    const client = freshClient();
    let statusCalls = 0;
    server.use(
      http.get("/api/legal-notices/status", () => {
        statusCalls += 1;
        return HttpResponse.json({ legalNoticePending: true, routes: [] });
      }),
      http.post("/api/legal-notices/confirmations", () =>
        errorResponse(500, "INTERNAL_ERROR", "fail"),
      ),
    );
    const first = render(
      <QueryClientProvider client={client}>
        <RoleChangeNoticeHost />
      </QueryClientProvider>,
    );
    const button = (await screen.findByRole("button", { name: "확인" })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await userEvent.click(button);
    await userEvent.click(await screen.findByRole("button", { name: "나중에 다시 확인" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(statusCalls).toBe(1);
    first.unmount();

    // 기본 유효기간(30초) 안의 재진입이어도 상태를 다시 받아 안내를 다시 연다.
    render(
      <QueryClientProvider client={client}>
        <RoleChangeNoticeHost />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("dialog", { name: COPY.roleChange.title })).not.toBeNull();
    expect(statusCalls).toBe(2);
  });
});

describe("①~⑤ 게이트의 신선도", () => {
  it("화면이 열릴 때마다 카탈로그를 새로 받고, 받기 전에는 캐시에 문구가 있어도 확인할 수 없다", async () => {
    const client = freshClient();
    client.setQueryData(legalNoticeQueryKeys.catalog, await catalogJson());
    let calls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", () => {
        calls += 1;
        return new Promise<never>(() => undefined);
      }),
    );
    const { result } = renderHook(() => useLegalNoticeGate(STAFF_APPROVE_NOTICE), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(calls).toBe(1));
    expect(result.current.state).toBe("loading");
    act(() => result.current.boxProps.onConfirmedChange(true));
    expect(result.current.canProceed).toBe(false);
  });
});

describe("⑥ 모달의 닫기 불변식과 중복 조회", () => {
  it("호스트가 새로 받은 카탈로그를 모달이 이어 써서 열린 직후 같은 요청을 되풀이하지 않는다", async () => {
    setMockLegalNoticePending(true);
    let catalogCalls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        catalogCalls += 1;
        return HttpResponse.json(await catalogJson());
      }),
    );
    render(
      <QueryClientProvider client={freshClient()}>
        <RoleChangeNoticeHost />
      </QueryClientProvider>,
    );
    const button = (await screen.findByRole("button", { name: "확인" })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(catalogCalls).toBe(1);
    expect(screen.queryByRole("button", { name: "나중에 다시 확인" })).toBeNull();
  });

  it("문구가 바뀌었다는 409 뒤 재조회가 영원히 지연돼도 나중에 다시 확인으로 닫을 수 있다", async () => {
    setMockLegalNoticePending(true);
    let catalogCalls = 0;
    let posts = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        catalogCalls += 1;
        if (catalogCalls >= 2) return new Promise<never>(() => undefined);
        return HttpResponse.json(await catalogJson());
      }),
      http.post("/api/legal-notices/confirmations", () => {
        posts += 1;
        return errorResponse(409, "LEGAL_NOTICE_STALE", "stale");
      }),
    );
    render(
      <QueryClientProvider client={freshClient()}>
        <RoleChangeNoticeHost />
      </QueryClientProvider>,
    );
    const button = (await screen.findByRole("button", { name: "확인" })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await userEvent.click(button);
    await waitFor(() => expect(catalogCalls).toBe(2));
    const later = await screen.findByRole("button", { name: "나중에 다시 확인" });
    expect((screen.getByRole("button", { name: "확인" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(later);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // 서버에는 확인이 남지 않았다(409 한 번 외에 성공한 기록 없음).
    expect(posts).toBe(1);
  });

  it("조회 중에도 확인 처리 중에도 나중에 다시 확인 버튼이 있다", async () => {
    server.use(http.get("/api/legal-notices/catalog", () => new Promise(() => undefined)));
    const onLater = vi.fn();
    const first = render(
      <QueryClientProvider client={freshClient()}>
        <RoleChangeNoticeDialog isOpen onConfirmed={vi.fn()} onLater={onLater} />
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "나중에 다시 확인" }));
    expect(onLater).toHaveBeenCalledOnce();
    first.unmount();

    server.resetHandlers();
    server.use(http.post("/api/legal-notices/confirmations", () => new Promise(() => undefined)));
    const onLater2 = vi.fn();
    render(
      <QueryClientProvider client={freshClient()}>
        <RoleChangeNoticeDialog isOpen onConfirmed={vi.fn()} onLater={onLater2} />
      </QueryClientProvider>,
    );
    const button = (await screen.findByRole("button", { name: "확인" })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await userEvent.click(button);
    await userEvent.click(await screen.findByRole("button", { name: "나중에 다시 확인" }));
    expect(onLater2).toHaveBeenCalledOnce();
  });
});
