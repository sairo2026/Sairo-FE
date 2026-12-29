// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import {
  patchMockFileRetention,
  resetMockFileRetention,
} from "@/mocks/handlers/ops-file-retention";
import { resetMockOpsSession } from "@/mocks/handlers/ops-session";
import { server, startMockServer } from "@/mocks/server";
import { renderOpsScreen } from "../home/testing/render-ops-screen";
import { requiredRolesFor, visibleMenu } from "../model/menu";
import type { OpsRole } from "../model/roles";
import { FileRetentionScreen } from "./file-retention-screen";
import {
  FileRetentionItemSchema,
  dueLabel,
  parseHoldDays,
  phaseOf,
  rawAccessHref,
} from "./file-retention-model";
import type { FileRetentionItem } from "./file-retention-model";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/ops/file-retention",
  useSearchParams: () => new URLSearchParams(),
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockOpsSession();
  resetMockFileRetention();
});
afterAll(() => stopServer());

const NOW = Date.parse("2026-12-29T00:00:00+09:00");
const INFINITE = "+292278994-08-17T16:12:55.192+09:00";

function item(patch: Partial<FileRetentionItem> = {}): FileRetentionItem {
  return {
    id: 1,
    targetType: "REGISTRATION_EVIDENCE",
    targetId: 101,
    officeId: 12,
    status: "PENDING",
    dueAt: "2027-01-10T00:00:00+09:00",
    ...patch,
  };
}

async function openScreen(roles: OpsRole[] = ["PRIVACY"]) {
  renderOpsScreen(<FileRetentionScreen />, roles);
  await screen.findByText("사무소 인증 증빙 102");
  return userEvent.setup();
}

function rowOf(text: string) {
  const row = screen.getByText(text).closest("tr");
  if (!row) throw new Error(`행을 찾을 수 없습니다: ${text}`);
  return within(row);
}

async function passStepUp(user: ReturnType<typeof userEvent.setup>) {
  const dialog = await screen.findByRole("dialog", { name: "운영자 재인증" });
  await within(dialog).findByText("현재 로그인한 운영자", { exact: false, selector: "p" });
  const confirm = within(dialog).getByRole("button", { name: "확인" });
  await waitFor(() => expect(confirm.getAttribute("aria-disabled")).not.toBe("true"));
  await user.type(within(dialog).getByLabelText("확인 코드"), "123456");
  await user.click(confirm);
}

describe("보관 상태 판정", () => {
  it.each<[string, Partial<FileRetentionItem>]>([
    ["DELETED", { status: "DELETED", holdUntil: "2027-02-01T00:00:00+09:00" }],
    ["HELD", { dueAt: "2026-12-01T00:00:00+09:00", holdUntil: "2027-01-01T00:00:00+09:00" }],
    ["OVERDUE", { dueAt: "2026-12-01T00:00:00+09:00", holdUntil: "2026-12-20T00:00:00+09:00" }],
    ["FAILED", { dueAt: "2026-12-01T00:00:00+09:00", lastErrorCode: "SHARED_OBJECT_KEY" }],
    ["KEEPING", {}],
    ["KEEPING", { dueAt: INFINITE }],
    ["UNKNOWN", { status: "ARCHIVED" }],
  ])("%s", (expected, patch) => {
    expect(phaseOf(item(patch), NOW)).toBe(expected);
  });

  it("기한이 무한대인 응답도 읽고 업무 진행 중으로 보인다", () => {
    const parsed = FileRetentionItemSchema.parse(item({ dueAt: INFINITE }));
    expect(dueLabel(parsed)).toBe("기한 없음(업무 진행 중)");
  });

  it("보류 기간은 1일에서 90일까지만 받는다", () => {
    expect(["", "0", "91", "1.5", "-1", "abc"].map(parseHoldDays)).toEqual(Array(6).fill(null));
    expect([parseHoldDays("1"), parseHoldDays("90")]).toEqual([1, 90]);
  });

  it("원본은 기존 원문 접근 요청으로만 잇고 삭제된 자료에는 잇지 않는다", () => {
    expect(rawAccessHref(item())).toBe(
      "/ops/raw-access/new?targetType=OFFICE_REGISTRATION&targetId=101&officeId=12",
    );
    expect(rawAccessHref(item({ targetType: "IMPORT_SOURCE_FILE", officeId: null }))).toBe(
      "/ops/raw-access/new?targetType=IMPORT_BATCH&targetId=101",
    );
    expect(rawAccessHref(item({ status: "DELETED" }))).toBeNull();
  });
});

describe("원본 파일 보관 화면", () => {
  it("개인정보담당에게만 메뉴와 화면을 연다", () => {
    expect(visibleMenu(["PRIVACY"]).map((menu) => menu.key)).toContain("file-retention");
    expect(visibleMenu(["REVIEW"]).map((menu) => menu.key)).not.toContain("file-retention");
    expect(requiredRolesFor("/ops/file-retention")).toEqual(["PRIVACY"]);
    renderOpsScreen(<FileRetentionScreen />, ["REVIEW"]);
    expect(screen.getByRole("alert").textContent).toContain("개인정보담당");
  });

  it("삭제된 자료는 처리와 원본 링크 없이 삭제 시각만 보인다", async () => {
    await openScreen();
    const deleted = rowOf("사무소 인증 증빙 101");
    expect(deleted.getByText("삭제됨")).toBeTruthy();
    expect(deleted.getByText(/파일 3개 삭제/)).toBeTruthy();
    expect(deleted.getByText("원본 없음")).toBeTruthy();
    expect(deleted.queryByRole("button")).toBeNull();
    expect(deleted.queryByRole("link")).toBeNull();
    expect(screen.getByText(/자동 삭제가 꺼져 있어/)).toBeTruthy();
  });

  it("역할에 맞는 링크만 보인다", async () => {
    await openScreen();
    expect(screen.queryByRole("link", { name: "인증 신청 보기" })).toBeNull();
    expect(screen.queryByRole("link", { name: "감사 기록 보기" })).toBeNull();
    cleanup();
    await openScreen(["PRIVACY", "REVIEW", "SECURITY_ADMIN"]);
    expect(
      rowOf("사무소 인증 증빙 102")
        .getByRole("link", { name: "인증 신청 보기" })
        .getAttribute("href"),
    ).toBe("/ops/registrations/102");
    expect(screen.getByRole("link", { name: "감사 기록 보기" })).toBeTruthy();
  });

  it("상태를 골라 조회하면 서버에 같은 조건을 보낸다", async () => {
    const user = await openScreen();
    await user.selectOptions(screen.getByLabelText("상태"), "HELD");
    await user.click(screen.getByRole("button", { name: "조회" }));
    await waitFor(() => expect(screen.queryByText("사무소 인증 증빙 102")).toBeNull());
    expect(await screen.findByText("사무소 인증 증빙 103")).toBeTruthy();
  });

  it("사유와 기간을 받고 재인증한 뒤에만 보류를 보낸다", async () => {
    const bodies: unknown[] = [];
    server.events.on("request:start", ({ request }) => {
      if (request.url.endsWith("/hold"))
        void request
          .clone()
          .json()
          .then((b) => bodies.push(b));
    });
    const user = await openScreen();
    await user.click(rowOf("사무소 인증 증빙 102").getByRole("button", { name: "보류" }));
    const dialog = screen.getByRole("dialog", { name: "삭제 보류" });
    const submit = within(dialog).getByRole("button", { name: "보류" });
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    await user.type(within(dialog).getByLabelText(/^보류 사유/), "분쟁 확인");
    await user.click(submit);
    await screen.findByRole("dialog", { name: "운영자 재인증" });
    expect(bodies).toEqual([]);
    await passStepUp(user);
    expect(await screen.findByText(/사무소 인증 증빙 102의 삭제를 .*보류했습니다/)).toBeTruthy();
    expect(bodies).toEqual([{ reason: "분쟁 확인", days: 30 }]);
    await waitFor(() => expect(rowOf("사무소 인증 증빙 102").getByText("보류 중")).toBeTruthy());
    server.events.removeAllListeners();
  });

  it("재인증을 취소하면 보내지 않고 입력을 남긴다", async () => {
    let posts = 0;
    server.use(
      http.post("/api/ops/file-retention/:id/hold", () => {
        posts += 1;
        return undefined;
      }),
    );
    const user = await openScreen();
    await user.click(rowOf("사무소 인증 증빙 102").getByRole("button", { name: "보류" }));
    const dialog = screen.getByRole("dialog", { name: "삭제 보류" });
    await user.type(within(dialog).getByLabelText(/^보류 사유/), "분쟁 확인");
    await user.click(within(dialog).getByRole("button", { name: "보류" }));
    const stepUp = await screen.findByRole("dialog", { name: "운영자 재인증" });
    await user.click(within(stepUp).getByRole("button", { name: "취소" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "운영자 재인증" })).toBeNull());
    expect(within(dialog).getByLabelText<HTMLTextAreaElement>(/^보류 사유/).value).toBe(
      "분쟁 확인",
    );
    expect(screen.queryByText(/보류했습니다/)).toBeNull();
    expect(posts).toBe(0);
  });

  it("창을 연 뒤 다른 운영자가 보류를 바꾸면 해제하지 않고 바뀐 내용을 다시 확인받는다", async () => {
    let posts = 0;
    server.use(
      http.post("/api/ops/file-retention/:id/release", () => {
        posts += 1;
        return undefined;
      }),
    );
    const user = await openScreen();
    await user.click(rowOf("사무소 인증 증빙 103").getByRole("button", { name: "해제" }));
    const dialog = screen.getByRole("dialog", { name: "보류 해제" });
    const reason = within(dialog).getByLabelText<HTMLTextAreaElement>(/^해제 사유/);
    await user.type(reason, "확인 완료");
    patchMockFileRetention(3, { holdReason: "새 분쟁 확인 중" });
    await user.click(within(dialog).getByRole("button", { name: "보류 해제" }));
    await passStepUp(user);
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "보류나 기한이 바뀌어 아직 처리하지 않았습니다",
    );
    expect(within(dialog).getByText("새 분쟁 확인 중")).toBeTruthy();
    expect(reason.value).toBe("확인 완료");
    expect(posts).toBe(0);
    await user.click(within(dialog).getByRole("button", { name: "보류 해제" }));
    expect(await screen.findByText(/103의 보류를 풀었습니다/)).toBeTruthy();
    expect(posts).toBe(1);
  });

  it.each([
    ["최신 상태를 읽지 못하면", "error", /최신 보류 상태를 확인하지 못해 처리하지 않았습니다/],
    ["그사이 보류가 풀렸으면", "released", /이미 보류가 풀렸거나 끝났거나 삭제된 자료라/],
  ] as const)("%s 해제를 보내지 않는다", async (_name, situation, message) => {
    let posts = 0;
    const user = await openScreen();
    await user.click(rowOf("사무소 인증 증빙 103").getByRole("button", { name: "해제" }));
    const dialog = screen.getByRole("dialog", { name: "보류 해제" });
    await user.type(within(dialog).getByLabelText(/^해제 사유/), "확인 완료");
    if (situation === "released") patchMockFileRetention(3, { holdUntil: null, holdReason: null });
    server.use(
      http.post("/api/ops/file-retention/:id/release", () => {
        posts += 1;
        return undefined;
      }),
      http.get("/api/ops/file-retention", () =>
        situation === "error" ? errorResponse(400, "INVALID_REQUEST", "오류") : undefined,
      ),
    );
    await user.click(within(dialog).getByRole("button", { name: "보류 해제" }));
    await passStepUp(user);
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(message);
    expect(posts).toBe(0);
  });

  it.each([
    ["보류", "기간 변경", "보류 기간 변경", "보류 기간 변경", /^보류 사유/, "hold"],
    ["해제", "해제", "보류 해제", "보류 해제", /^해제 사유/, "release"],
  ] as const)(
    "%s 중 서버가 409로 바뀐 보류를 알리면 자동으로 다시 보내지 않고 새 값으로 다시 확인받는다",
    async (_name, open, title, submit, label, action) => {
      patchMockFileRetention(3, { holdVersion: 41 });
      const bodies: Array<Record<string, unknown>> = [];
      server.use(
        http.post(`/api/ops/file-retention/:id/${action}`, async ({ request }) => {
          bodies.push((await request.clone().json()) as Record<string, unknown>);
          return undefined;
        }),
      );
      const user = await openScreen();
      await user.click(rowOf("사무소 인증 증빙 103").getByRole("button", { name: open }));
      const dialog = screen.getByRole("dialog", { name: title });
      const reason = within(dialog).getByLabelText<HTMLTextAreaElement>(label);
      await user.type(reason, "확인 완료");
      // 같은 기한과 사유로 풀었다 다시 걸어도 서버의 비교 값은 달라진다.
      patchMockFileRetention(3, { holdVersion: 43 });
      await user.click(within(dialog).getByRole("button", { name: submit }));
      await passStepUp(user);
      expect((await within(dialog).findByRole("alert")).textContent).toContain(
        "보류나 기한이 바뀌어 아직 처리하지 않았습니다",
      );
      expect(reason.value).toBe("확인 완료");
      expect(bodies.map((body) => body.holdVersion)).toEqual([41]);
      await user.click(within(dialog).getByRole("button", { name: submit }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(bodies.map((body) => body.holdVersion)).toEqual([41, 43]);
    },
  );

  it("그사이 삭제된 자료는 409 뒤에 다시 확인받지 않고 끝난 상태를 알린다", async () => {
    patchMockFileRetention(3, { holdVersion: 41 });
    const user = await openScreen();
    await user.click(rowOf("사무소 인증 증빙 103").getByRole("button", { name: "해제" }));
    const dialog = screen.getByRole("dialog", { name: "보류 해제" });
    await user.type(within(dialog).getByLabelText(/^해제 사유/), "확인 완료");
    patchMockFileRetention(3, { status: "DELETED", holdUntil: null, holdVersion: 42 });
    await user.click(within(dialog).getByRole("button", { name: "보류 해제" }));
    await passStepUp(user);
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(
      /이미 보류가 풀렸거나 끝났거나 삭제된 자료라/,
    );
  });

  it("보류 기간이 끝난 자료에는 해제 단추가 없다", async () => {
    patchMockFileRetention(3, { holdUntil: "2026-01-01T00:00:00+09:00" });
    await openScreen();
    const row = rowOf("사무소 인증 증빙 103");
    expect(row.queryByRole("button", { name: "해제" })).toBeNull();
    expect(row.getByRole("button", { name: "보류" })).toBeTruthy();
  });

  it("기한이 지난 자료의 해제는 보류 사유와 되돌릴 수 없음을 먼저 보인다", async () => {
    server.use(
      http.get("/api/ops/file-retention/summary", () =>
        HttpResponse.json({ deleteEnabled: true, pending: 4, overdue: 1, held: 1, deleted: 1 }),
      ),
    );
    const user = await openScreen();
    await user.click(rowOf("사무소 인증 증빙 103").getByRole("button", { name: "해제" }));
    const dialog = screen.getByRole("dialog", { name: "보류 해제" });
    expect(within(dialog).getByText("인증 결과 이의 확인 중")).toBeTruthy();
    expect(within(dialog).getByText(/되돌릴 수 없습니다/)).toBeTruthy();
    expect(within(dialog).getByText(/이름, 연락처, 파일 이름은 적지 마세요\./)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/^해제 사유/), "확인 완료");
    await user.click(within(dialog).getByRole("button", { name: "보류 해제" }));
    await passStepUp(user);
    expect(await screen.findByText("사무소 인증 증빙 103의 보류를 풀었습니다.")).toBeTruthy();
  });

  it("해제 사유가 비었거나 공백뿐이면 보내지 않고, 적으면 앞뒤 공백을 빼고 보낸다", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post("/api/ops/file-retention/:id/release", async ({ request }) => {
        bodies.push(await request.clone().json());
        return undefined;
      }),
    );
    const user = await openScreen();
    await user.click(rowOf("사무소 인증 증빙 103").getByRole("button", { name: "해제" }));
    const dialog = screen.getByRole("dialog", { name: "보류 해제" });
    const submit = within(dialog).getByRole("button", { name: "보류 해제" });
    const reason = within(dialog).getByLabelText(/^해제 사유/);
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    await user.type(reason, "   ");
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    await user.type(reason, "정산 확인을 마침 ");
    await user.click(submit);
    await passStepUp(user);
    expect(await screen.findByText(/103의 보류를 풀었습니다/)).toBeTruthy();
    expect(bodies).toEqual([{ reason: "정산 확인을 마침" }]);
  });

  it("해제 사유가 길다고 서버가 거절하면 입력란에 알리고 입력을 남긴다", async () => {
    server.use(
      http.post("/api/ops/file-retention/:id/release", () =>
        mockErrors.validation([{ field: "reason", code: "TOO_LONG", message: "길이" }]),
      ),
    );
    const user = await openScreen();
    await user.click(rowOf("사무소 인증 증빙 103").getByRole("button", { name: "해제" }));
    const dialog = screen.getByRole("dialog", { name: "보류 해제" });
    const reason = within(dialog).getByLabelText<HTMLTextAreaElement>(/^해제 사유/);
    await user.type(reason, "확인 완료");
    await user.click(within(dialog).getByRole("button", { name: "보류 해제" }));
    await passStepUp(user);
    await waitFor(() => expect(reason.getAttribute("aria-invalid")).toBe("true"));
    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
    expect(reason.value).toBe("확인 완료");
  });

  it.each([
    ["보류", "102", "보류", "삭제 보류", /^보류 사유/, "hold", /보류했습니다/],
    ["해제", "103", "해제", "보류 해제", /^해제 사유/, "release", /보류를 풀었습니다/],
  ] as const)(
    "%s 중 서버가 401로 재인증을 요구하면 입력을 남긴 채 재인증하고 이어서 보낸다",
    async (_name, targetId, open, title, label, action, done) => {
      const bodies: unknown[] = [];
      server.use(
        http.post(`/api/ops/file-retention/:id/${action}`, async ({ request }) => {
          bodies.push(await request.clone().json());
          // 화면은 방금 재인증했지만 서버에서는 이미 끝난 상황이다.
          return bodies.length === 1 ? mockErrors.stepUpRequired() : undefined;
        }),
      );
      const user = await openScreen();
      await user.click(rowOf(`사무소 인증 증빙 ${targetId}`).getByRole("button", { name: open }));
      const dialog = screen.getByRole("dialog", { name: title });
      await user.type(within(dialog).getByLabelText(label), "확인 완료");
      await user.click(
        within(dialog).getByRole("button", { name: title === "삭제 보류" ? "보류" : title }),
      );
      await passStepUp(user);
      await waitFor(() => expect(bodies).toHaveLength(1));
      // 앞서 쓴 코드가 남은 창이 아니라 비어 있는 새 창이 열려야 한다.
      await waitFor(() => {
        const again = screen.getByRole("dialog", { name: "운영자 재인증" });
        expect(within(again).getByLabelText<HTMLInputElement>("확인 코드").value).toBe("");
      });
      expect(within(dialog).getByLabelText<HTMLTextAreaElement>(label).value).toBe("확인 완료");
      await passStepUp(user);
      expect(await screen.findByText(done)).toBeTruthy();
      expect(bodies).toHaveLength(2);
      expect(bodies[1]).toEqual(bodies[0]);
    },
  );

  it.each([
    [409, "INVALID_TRANSITION", /이미 삭제됐거나 삭제가 진행 중인 자료/],
    [500, "INTERNAL_ERROR", /처리 결과를 확인하지 못했습니다/],
    [403, "FORBIDDEN", /할 수 있는 운영 역할이 아닙니다/],
  ])("보류가 %s로 실패하면 이유를 구분해 알린다", async (status, code, message) => {
    server.use(
      http.post("/api/ops/file-retention/:id/hold", () => errorResponse(status, code, "오류")),
    );
    const user = await openScreen();
    await user.click(rowOf("사무소 인증 증빙 102").getByRole("button", { name: "보류" }));
    const dialog = screen.getByRole("dialog", { name: "삭제 보류" });
    await user.type(within(dialog).getByLabelText(/^보류 사유/), "분쟁 확인");
    await user.click(within(dialog).getByRole("button", { name: "보류" }));
    await passStepUp(user);
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(message);
  });
});
