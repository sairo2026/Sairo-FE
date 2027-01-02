// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockBulkJobs, setMockBulkJobsEnabled } from "@/mocks/handlers/bulk-jobs";
import {
  buildMockProperty,
  getMockPropertyState,
  resetMockPropertyState,
  setMockPropertyState,
} from "@/mocks/handlers/property";
import { server, startMockServer } from "@/mocks/server";
import { BulkJobDialog } from "@/shared/components/bulk-jobs/bulk-job-dialog";
import type { BulkJob } from "@/shared/components/bulk-jobs/bulk-jobs.api";
import { bulkJobKeys, readOnlyUnassigned } from "@/shared/components/bulk-jobs/use-bulk-jobs";
import { createQueryClient } from "@/shared/api/query-client";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import { renderOffice } from "@/shared/testing/office-render";
import { PropertyListScreen } from "./property-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/properties",
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockPropertyState();
  resetMockBulkJobs();
});
afterAll(() => stopServer());

const SLOW = { timeout: 8_000 };
const draft = (propertyId: number, over = {}) =>
  buildMockProperty({
    propertyId,
    name: `임시 ${propertyId}`,
    registrationStage: "DRAFT",
    ...over,
  });

function captureCreates(
  respond: (count: number) => Response | undefined = () => undefined,
  path = "/api/bulk-jobs",
) {
  const sent: Array<{ key: string | null; body: unknown }> = [];
  server.use(
    http.post(path, async ({ request }) => {
      sent.push({
        key: request.headers.get("Idempotency-Key"),
        body: await request.clone().json(),
      });
      return respond(sent.length);
    }),
  );
  return sent;
}

async function open(user: ReturnType<typeof userEvent.setup>, name: string) {
  // 카테고리 변경은 일괄 작업을 쓸 수 있을 때만 나오므로 확인이 끝났다는 신호로 쓴다.
  await screen.findByRole("button", { name: "카테고리 변경" });
  const button = screen.getByRole("button", { name });
  await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
  await user.click(button);
  return screen.findByRole("dialog");
}

/** 아무것도 고르지 않고 열었을 때 조건에 맞는 전체를 직접 고른다. */
async function openAll(user: ReturnType<typeof userEvent.setup>, name: string) {
  const dialog = await open(user, name);
  await user.click(within(dialog).getByRole("radio", { name: "지금 조건에 맞는 전체" }));
  return dialog;
}

/** 창을 연 뒤 다른 사람이 고친 것처럼 매물을 바꾼다. */
function editProperties(change: (propertyId: number) => { managingMembershipId?: number | null }) {
  setMockPropertyState({
    properties: getMockPropertyState().properties.map((item) => ({
      ...item,
      version: 5,
      ...change(item.propertyId),
    })),
  });
}

const count = (label: string) =>
  within(screen.getByRole("dialog")).getByText(label, { selector: "dt" }).nextElementSibling
    ?.textContent;

/** 지금 로그인한 구성원. 합성 작업은 2번 구성원이 만든 것으로 남는다. */
const signIn = (membershipId: number) =>
  server.use(
    http.get("/api/memberships/me", () =>
      HttpResponse.json({
        membershipId,
        officeId: 12,
        officeName: "합성 사무소",
        role: "OWNER",
        status: "APPROVED",
        requestSource: "REQUEST",
        createdAt: "2026-11-01T09:00:00+09:00",
        updatedAt: "2026-11-01T09:00:00+09:00",
        version: 1,
      }),
    ),
  );

describe("매물 일괄 작업", () => {
  it("다른 사람이 만든 활성 등록에서 담당자가 비어 있는 매물은 이어 보내지 않는다", async () => {
    signIn(7);
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1, { address: null }), draft(2)] });
    const created = captureCreates();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    const dialog = await openAll(user, "활성 등록");
    await user.click(await within(dialog).findByRole("button", { name: /시작$/ }));
    setMockPropertyState({
      properties: [
        draft(1, {
          address: "서울특별시 종로구 시험로 1",
          managingMembershipId: null,
          managingMemberName: null,
          version: 9,
        }),
      ],
    });
    await user.click(await screen.findByRole("button", { name: "남은 항목 다시 시도" }, SLOW));
    await user.click(await screen.findByRole("button", { name: "지금 내용 확인" }, SLOW));
    await user.click(await screen.findByRole("checkbox", { name: /새 작업으로 바꿉니다/ }));
    expect(await screen.findByText(/이 작업을 만든 사람만 이어서 처리/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "고른 1건 새 작업으로 처리" }));
    expect(created).toHaveLength(1);
  }, 30_000);

  it("주소가 없는 매물 수를 먼저 알리고, 고친 매물은 지금 내용을 확인한 뒤 새 작업으로 처리한다", async () => {
    signIn(2);
    setMockBulkJobsEnabled(true);
    setMockPropertyState({
      properties: [draft(1), draft(2), draft(3, { address: null }), draft(4)],
    });
    const created = captureCreates();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    const dialog = await openAll(user, "활성 등록");
    expect(await within(dialog).findByText("대상 4건 중 처리할 수 있는 3건")).not.toBeNull();
    expect(within(dialog).getByText(/^1건: 주소가 없습니다/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "3건 시작" }));
    await screen.findByText("처리를 마침", undefined, SLOW);
    expect(created[0]?.body).toEqual({
      kind: "PROPERTY_ACTIVATE",
      selection: { type: "FILTER", property: {} },
    });
    expect([count("변경"), count("실패")]).toEqual(["3건", "1건"]);
    const link = await within(screen.getByRole("dialog")).findByRole("link", { name: "임시 3" });
    expect(link.getAttribute("href")).toBe("/properties/3");
    expect(screen.getByText(/주소를 입력한 뒤 목록에서 다시 처리/)).not.toBeNull();

    setMockPropertyState({
      properties: getMockPropertyState().properties.map((item) =>
        item.propertyId === 3
          ? { ...item, address: "서울특별시 종로구 시험로 1", version: 9 }
          : item,
      ),
    });
    // 서버는 작업을 만들 때의 버전을 지키므로 고친 매물은 충돌로 남고, 충돌만 남으면 다시 시도할 수 없다.
    await user.click(screen.getByRole("button", { name: "남은 항목 다시 시도" }));
    await user.click(await screen.findByRole("button", { name: "지금 내용 확인" }, SLOW));
    expect(await screen.findByText(/지금 내용: 임시저장 .*시험로 1$/)).not.toBeNull();
    expect(await screen.findByText(/비어 있는 담당자: 이중개$/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "남은 항목 다시 시도" })).toBeNull();
    await user.click(
      screen.getByRole("checkbox", { name: "임시 3 확인했고 새 작업으로 바꿉니다" }),
    );
    await user.click(screen.getByRole("button", { name: "고른 1건 새 작업으로 처리" }));
    await screen.findByText(/고른 항목을 새 작업으로 처리합니다/);
    await waitFor(() => expect(count("변경")).toBe("1건"), SLOW);
    expect(created).toHaveLength(2);
    expect(created[1]?.body).toEqual({
      kind: "PROPERTY_ACTIVATE",
      // 번호를 직접 보내지 않는다. 보내면 파일의 담당자를 찾지 못한 매물까지 그 사람에게 넘어간다.
      selection: { type: "ITEMS", items: [{ id: 3, version: 9 }] },
    });
  }, 30_000);

  it("충돌만 남으면 다시 시도를 보이지 않고, 지금 담당자를 보여 준 뒤 고른 매물만 새 작업으로 보낸다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1), draft(2), draft(3)] });
    const created = captureCreates((sent) => (sent === 2 ? mockErrors.server() : undefined));
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    for (const name of ["임시 1", "임시 2", "임시 3"]) {
      await user.click(await screen.findByRole("checkbox", { name: `${name} 선택` }));
    }
    const dialog = await open(user, "담당자 변경");
    await within(dialog).findByRole("option", { name: "김대표" });
    await user.selectOptions(within(dialog).getByLabelText("새 담당자"), "김대표");
    const start = await within(dialog).findByRole("button", { name: "3건 시작" });
    // 창을 연 뒤 다른 사람이 세 매물을 모두 고쳤고, 그중 하나는 이미 같은 담당자다.
    setMockPropertyState({
      properties: getMockPropertyState().properties.map((item) => ({
        ...item,
        version: 5,
        ...(item.propertyId === 3
          ? { managingMembershipId: 1, managingMemberName: "김대표" }
          : { managingMembershipId: 2, managingMemberName: "이중개" }),
      })),
    });
    await user.click(start);
    const review = await screen.findByRole("button", { name: "지금 내용 확인" }, SLOW);
    expect(count("실패")).toBe("3건");
    expect(screen.queryByRole("button", { name: "남은 항목 다시 시도" })).toBeNull();
    await user.click(review);
    expect(await screen.findAllByText(/지금 내용: .*담당 이중개/)).toHaveLength(2);
    expect(screen.getByText("이미 이 담당자입니다.")).not.toBeNull();
    expect(screen.getAllByRole("checkbox", { name: /확인했고 새 작업으로 바꿉니다/ })).toHaveLength(
      2,
    );
    expect(await screen.findByText("새 담당자: 김대표")).not.toBeNull();
    const none = screen.getByRole("button", { name: "고른 0건 새 작업으로 처리" });
    expect(none.getAttribute("aria-disabled")).toBe("true");
    await user.click(none);
    expect(created).toHaveLength(1);

    await user.click(
      screen.getByRole("checkbox", { name: "임시 1 확인했고 새 작업으로 바꿉니다" }),
    );
    const send = screen.getByRole("button", { name: "고른 1건 새 작업으로 처리" });
    await user.click(send);
    // 결과를 모르면 같은 키로 다시 보내 작업이 두 번 만들어지지 않게 한다.
    expect(await screen.findByText(/두 번 만들어지지 않습니다/)).not.toBeNull();
    await waitFor(() => expect(send.getAttribute("aria-disabled")).toBeNull());
    await user.click(send);
    await screen.findByText(/고른 항목을 새 작업으로 처리합니다/);
    await waitFor(() => expect(count("변경")).toBe("1건"), SLOW);
    expect(created[1]?.body).toEqual({
      kind: "PROPERTY_ASSIGN",
      selection: { type: "ITEMS", items: [{ id: 1, version: 5 }] },
      managingMembershipId: 1,
    });
    expect(created[2]).toEqual(created[1]);
    expect(getMockPropertyState().properties.map((item) => item.managingMembershipId)).toEqual([
      1, 2, 1,
    ]);
  }, 30_000);

  it("활성 매물만 고르고 활성 등록을 눌러도 임시저장 전체를 대상으로 삼지 않는다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({
      properties: [
        draft(1),
        draft(2),
        buildMockProperty({ propertyId: 3, name: "활성 3", registrationStage: "ACTIVE" }),
      ],
    });
    const previews = captureCreates(undefined, "/api/bulk-jobs/preview");
    const created = captureCreates();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("checkbox", { name: "활성 3 선택" }));
    const dialog = await open(user, "활성 등록");
    const all = within(dialog).getByRole<HTMLInputElement>("radio", {
      name: "지금 조건에 맞는 전체",
    });
    expect(all.checked).toBe(false);
    expect(within(dialog).getByText(/고른 1건 가운데 임시저장 매물은 0건\s*입니다/)).not.toBeNull();
    const start = within(dialog).getByRole("button", { name: "시작" });
    expect(start.getAttribute("aria-disabled")).toBe("true");
    await user.click(start);
    await delay(50);
    expect(previews).toHaveLength(0);
    expect(created).toHaveLength(0);

    await user.click(all);
    expect(within(dialog).getByText(/조건에 맞는 전체를 처리합니다/)).not.toBeNull();
    await user.click(await within(dialog).findByRole("button", { name: "2건 시작" }));
    await screen.findByText("처리를 마침", undefined, SLOW);
    expect(created.map((item) => item.body)).toEqual([
      { kind: "PROPERTY_ACTIVATE", selection: { type: "FILTER", property: {} } },
    ]);
  }, 15_000);

  it("1,000건을 넘게 고르면 알리기만 하고, 전체는 조건과 건수를 보고 직접 골라야 보낸다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1), draft(2)] });
    const previews = captureCreates(undefined, "/api/bulk-jobs/preview");
    const created = captureCreates();
    const user = userEvent.setup();
    renderOffice(
      <BulkJobDialog
        kind="PROPERTY_ACTIVATE"
        selected={Array.from({ length: 1_001 }, (_, index) => ({
          id: index + 1,
          version: 1,
          name: `임시 ${index + 1}`,
        }))}
        filter={{
          selection: { type: "FILTER", property: { keyword: "임시" } },
          conditions: ["검색어 ‘임시’"],
        }}
        onClose={vi.fn()}
      />,
      { role: "OWNER" },
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/한 번에 1,000건까지 처리할 수 있습니다/)).not.toBeNull();
    const radios = within(dialog).getAllByRole<HTMLInputElement>("radio");
    expect(radios.map((radio) => [radio.checked, radio.disabled])).toEqual([
      [false, true],
      [false, false],
    ]);
    await user.click(within(dialog).getByRole("button", { name: "시작" }));
    await delay(50);
    expect(previews).toHaveLength(0);
    expect(created).toHaveLength(0);

    await user.click(within(dialog).getByRole("radio", { name: "지금 조건에 맞는 전체" }));
    expect(within(dialog).getByText(/^조건: 검색어 ‘임시’/)).not.toBeNull();
    const body = {
      kind: "PROPERTY_ACTIVATE",
      selection: { type: "FILTER", property: { keyword: "임시" } },
    };
    await user.click(await within(dialog).findByRole("button", { name: "2건 시작" }));
    await screen.findByText("처리를 마침", undefined, SLOW);
    expect(previews[0]?.body).toEqual(body);
    expect(created.map((item) => item.body)).toEqual([body]);
  }, 15_000);

  it("빈 담당자만 채우기로 시작했으면 충돌 뒤 새 작업도 그 조건을 이어 가고 남이 정한 담당자를 덮어쓰지 않는다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({
      properties: [1, 2].map((id) => draft(id, { managingMembershipId: null })),
    });
    const created = captureCreates();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    for (const name of ["임시 1", "임시 2"]) {
      await user.click(await screen.findByRole("checkbox", { name: `${name} 선택` }));
    }
    const dialog = await open(user, "담당자 변경");
    await within(dialog).findByRole("option", { name: "김대표" });
    await user.selectOptions(within(dialog).getByLabelText("새 담당자"), "김대표");
    await user.click(
      within(dialog).getByRole("checkbox", { name: "담당자가 비어 있는 매물만 채우기" }),
    );
    const start = await within(dialog).findByRole("button", { name: "2건 시작" });
    editProperties((id) => ({ managingMembershipId: id === 1 ? 2 : null }));
    await user.click(start);
    await user.click(await screen.findByRole("button", { name: "지금 내용 확인" }, SLOW));
    expect(await screen.findByText("이미 다른 담당자가 있어 바꾸지 않습니다.")).not.toBeNull();
    expect(screen.queryByRole("checkbox", { name: /^임시 1 확인했고/ })).toBeNull();
    expect(await screen.findByText("새 담당자: 김대표 (담당자가 비어 있는 매물만)")).not.toBeNull();
    expect(screen.queryByText(/골랐는지 확인할 수 없어/)).toBeNull();
    await user.click(
      screen.getByRole("checkbox", { name: "임시 2 확인했고 새 작업으로 바꿉니다" }),
    );
    await user.click(screen.getByRole("button", { name: "고른 1건 새 작업으로 처리" }));
    await screen.findByText(/고른 항목을 새 작업으로 처리합니다/);
    await waitFor(() => expect(count("변경")).toBe("1건"), SLOW);
    expect(created[1]?.body).toEqual({
      kind: "PROPERTY_ASSIGN",
      selection: { type: "ITEMS", items: [{ id: 2, version: 5 }] },
      managingMembershipId: 1,
      onlyUnassigned: true,
    });
    expect(getMockPropertyState().properties.map((item) => item.managingMembershipId)).toEqual([
      2, 1,
    ]);
  }, 30_000);

  it("처음 조건을 알 수 없는 작업을 이어 가면 담당자가 없는 매물만 보낸다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1), draft(2)] });
    const created = captureCreates();
    const user = userEvent.setup();
    const first = renderOffice(<PropertyListScreen />, { role: "OWNER" });
    for (const name of ["임시 1", "임시 2"]) {
      await user.click(await screen.findByRole("checkbox", { name: `${name} 선택` }));
    }
    const dialog = await open(user, "담당자 변경");
    await within(dialog).findByRole("option", { name: "김대표" });
    await user.selectOptions(within(dialog).getByLabelText("새 담당자"), "김대표");
    const start = await within(dialog).findByRole("button", { name: "2건 시작" });
    editProperties((id) => ({ managingMembershipId: id === 1 ? 2 : null }));
    await user.click(start);
    await screen.findByText("처리를 마침", undefined, SLOW);
    first.unmount();

    // 새로 연 화면은 이 작업을 어떤 조건으로 시작했는지 모른다.
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "최근 일괄 작업" }));
    const list = await screen.findByRole("list", { name: "최근 일괄 작업" });
    await user.click(within(list).getByRole("button", { name: /매물 담당자 변경 2건/ }));
    await user.click(await screen.findByRole("button", { name: "지금 내용 확인" }, SLOW));
    expect(await screen.findByText(/골랐는지 확인할 수 없어/)).not.toBeNull();
    expect(await screen.findByText("이미 다른 담당자가 있어 바꾸지 않습니다.")).not.toBeNull();
    await user.click(
      screen.getByRole("checkbox", { name: "임시 2 확인했고 새 작업으로 바꿉니다" }),
    );
    const send = screen.getByRole("button", { name: "고른 1건 새 작업으로 처리" });
    await waitFor(() => expect(send.getAttribute("aria-disabled")).toBeNull());
    await user.click(send);
    await waitFor(() => expect(created).toHaveLength(2));
    expect(created[1]?.body).toEqual({
      kind: "PROPERTY_ASSIGN",
      selection: { type: "ITEMS", items: [{ id: 2, version: 5 }] },
      managingMembershipId: 1,
      onlyUnassigned: true,
    });
  }, 30_000);

  it("서버가 알려 준 조건을 이 탭에서 기억한 조건보다 먼저 쓴다", () => {
    const client = createQueryClient();
    const job = (onlyUnassigned?: boolean) =>
      ({ jobId: 1, kind: "PROPERTY_ASSIGN", onlyUnassigned }) as BulkJob;
    expect(readOnlyUnassigned(client, job())).toBeNull();
    client.setQueryData(bulkJobKeys.onlyUnassigned(1), true);
    expect(readOnlyUnassigned(client, job())).toBe(true);
    expect(readOnlyUnassigned(client, job(false))).toBe(false);
  });

  it("창을 닫은 동안 끝난 작업을 상세 조회 없이 매물 목록에 반영한다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1), draft(2), draft(3), draft(4)] });
    const details = vi.fn();
    server.use(
      http.get("/api/bulk-jobs/:jobId", () => {
        details();
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    const dialog = await openAll(user, "활성 등록");
    await user.click(await within(dialog).findByRole("button", { name: "4건 시작" }));
    await screen.findByText("처리하는 중 (4건 중 2건)");
    await user.click(screen.getByRole("button", { name: "닫기" }));
    const asked = details.mock.calls.length;
    const lastRow = screen.getByRole("link", { name: "임시 4" }).closest("tr");
    if (!lastRow) throw new Error("매물 줄을 찾지 못했습니다.");
    expect(within(lastRow).getByText("임시저장")).not.toBeNull();
    await waitFor(() => {
      const row = screen.getByRole("link", { name: "임시 4" }).closest("tr");
      expect(row?.textContent).toContain("활성");
      expect(row?.textContent).not.toContain("임시저장");
    }, SLOW);
    expect(screen.getByRole("button", { name: "최근 일괄 작업" })).not.toBeNull();
    expect(details.mock.calls.length).toBe(asked);
  }, 15_000);

  it("카테고리를 불러오지 못하면 알리고, 다시 불러와 고를 수 있게 한다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1)] });
    let isFailing = true;
    server.use(
      http.get("/api/property-categories", () => (isFailing ? mockErrors.server() : undefined)),
    );
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("checkbox", { name: "임시 1 선택" }));
    const dialog = await open(user, "카테고리 변경");
    expect(await within(dialog).findByText(/카테고리 목록을 불러오지 못했습니다/)).not.toBeNull();
    isFailing = false;
    await user.click(within(dialog).getByRole("button", { name: "다시 불러오기" }));
    expect(await within(dialog).findByRole("option", { name: "주차장" })).not.toBeNull();
    expect(within(dialog).queryByText(/카테고리 목록을 불러오지 못했습니다/)).toBeNull();
  });

  it("창을 닫아도 최근 일괄 작업에서 이어 볼 수 있다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1), draft(2), draft(3), draft(4)] });
    const user = userEvent.setup();
    const first = renderOffice(<PropertyListScreen />, { role: "OWNER" });
    const dialog = await openAll(user, "활성 등록");
    await user.click(await within(dialog).findByRole("button", { name: "4건 시작" }));
    await screen.findByText(/^처리하는 중/);
    first.unmount();

    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "최근 일괄 작업 (진행 중 1)" }));
    const list = await screen.findByRole("list", { name: "최근 일괄 작업" });
    await user.click(within(list).getByRole("button", { name: /매물 활성 등록 4건/ }));
    await screen.findByText("처리를 마침", undefined, SLOW);
    expect(count("변경")).toBe("4건");
  }, 15_000);

  it("작업 취소를 누르면 이미 바뀐 항목은 그대로라고 알린다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1), draft(2), draft(3), draft(4)] });
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    const dialog = await openAll(user, "활성 등록");
    await user.click(await within(dialog).findByRole("button", { name: "4건 시작" }));
    await screen.findByText("처리하는 중 (4건 중 2건)");
    await user.click(screen.getByRole("button", { name: "작업 취소" }));
    expect(await screen.findByText("취소하기 전에 바뀐 항목은 그대로 둡니다.")).not.toBeNull();
    expect(count("처리하지 않음")).toBe("2건");
    const active = getMockPropertyState().properties.filter(
      (item) => item.registrationStage === "ACTIVE",
    );
    expect(active).toHaveLength(2);
  });

  it("고른 매물의 카테고리를 화면이 본 버전으로 바꾸고, 결과를 모르면 같은 키로 다시 보낸다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1, { version: 7 }), draft(2)] });
    const created = captureCreates((sent) => (sent === 1 ? mockErrors.server() : undefined));
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("checkbox", { name: "임시 1 선택" }));
    const dialog = await open(user, "카테고리 변경");
    expect(within(dialog).getByText("바꿀 값을 고르면 대상 건수를 확인합니다.")).not.toBeNull();
    await user.selectOptions(within(dialog).getByLabelText("바꿀 카테고리"), "주차장");
    const submit = await within(dialog).findByRole("button", { name: "1건 시작" });
    await user.click(submit);
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "두 번 만들어지지 않습니다",
    );
    await waitFor(() => expect(submit.getAttribute("aria-disabled")).toBeNull());
    await user.click(submit);
    await screen.findByText("처리를 마침", undefined, SLOW);
    expect(created).toHaveLength(2);
    expect(created[1]).toEqual(created[0]);
    expect(created[0]?.body).toEqual({
      kind: "PROPERTY_CATEGORY",
      selection: { type: "ITEMS", items: [{ id: 1, version: 7 }] },
      categoryId: 11,
    });
    expect(getMockPropertyState().properties.map((item) => item.categoryName)[0]).toBe("주차장");
  }, 15_000);

  it("담당자가 비어 있는 매물만 채우도록 보낸다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1, { managingMembershipId: null }), draft(2)] });
    const created = captureCreates();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    const dialog = await openAll(user, "담당자 변경");
    await within(dialog).findByRole("option", { name: "김대표" });
    await user.selectOptions(within(dialog).getByLabelText("새 담당자"), "김대표");
    await user.click(
      within(dialog).getByRole("checkbox", { name: "담당자가 비어 있는 매물만 채우기" }),
    );
    await user.click(await within(dialog).findByRole("button", { name: "2건 시작" }));
    await screen.findByText("처리를 마침", undefined, SLOW);
    expect(created[0]?.body).toMatchObject({ managingMembershipId: 1, onlyUnassigned: true });
    expect([count("변경"), count("바꿀 것 없음")]).toEqual(["1건", "1건"]);
  }, 15_000);

  it("다른 계정으로 바뀌면 열려 있던 작업 창을 닫는다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1)] });
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await open(user, "활성 등록");
    act(() => forgetConfirmedSessionPrincipalInTab("member"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("취소를 기다리는 사이 계정이 바뀌면 이전 계정의 작업 응답을 남기지 않는다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1), draft(2), draft(3), draft(4)] });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const cancelled = vi.fn();
    server.use(
      http.post("/api/bulk-jobs/:jobId/cancel", async () => {
        cancelled();
        await held;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<PropertyListScreen />, { role: "OWNER" });
    const dialog = await openAll(user, "활성 등록");
    await user.click(await within(dialog).findByRole("button", { name: "4건 시작" }));
    await screen.findByText("처리하는 중 (4건 중 2건)");
    await user.click(screen.getByRole("button", { name: "작업 취소" }));
    await waitFor(() => expect(cancelled).toHaveBeenCalledTimes(1));
    act(() => forgetConfirmedSessionPrincipalInTab("member"));
    queryClient.clear();
    release();
    await delay(100);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(queryClient.getQueryData(bulkJobKeys.detail(7_001))).toBeUndefined();
  });

  it("일괄 작업이 없는 서버에서는 카테고리 변경을 숨기고, 담당자는 기존 재배정 API(POST /api/work/reassign)로 고른 매물만 바꾼다", async () => {
    setMockPropertyState({ properties: [draft(1), draft(2)] });
    const reassigned = captureCreates(undefined, "/api/work/reassign");
    const created = captureCreates();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "AGENT" });
    const assign = await screen.findByRole("button", { name: "담당자 변경" });
    expect(screen.queryByRole("button", { name: "카테고리 변경" })).toBeNull();
    expect(screen.queryByRole("button", { name: /최근 일괄 작업/ })).toBeNull();
    await user.click(await screen.findByRole("checkbox", { name: "임시 1 선택" }));
    await user.click(assign);
    const dialog = await screen.findByRole("dialog", {
      name: "선택한 매물 1건의 담당자를 바꾸시겠습니까?",
    });
    await within(dialog).findByRole("option", { name: "김대표" });
    await user.selectOptions(within(dialog).getByLabelText("새 담당자"), "김대표");
    await user.click(within(dialog).getByRole("button", { name: "담당자 변경" }));
    await screen.findByRole("dialog", { name: "매물 1건의 담당자를 바꿨습니다." });
    expect(reassigned.map((item) => item.body)).toEqual([
      { toMembershipId: 1, items: [{ targetType: "PROPERTY", targetId: 1, version: 1 }] },
    ]);
    expect(created).toHaveLength(0);
    expect(getMockPropertyState().properties.map((item) => item.managingMembershipId)).toEqual([
      1, 2,
    ]);
  });

  it("중개보조원에게는 담당자·카테고리 일괄 변경을 보이지 않고 지원 여부도 묻지 않는다", async () => {
    setMockBulkJobsEnabled(true);
    const asked = vi.fn();
    server.use(
      http.get("/api/bulk-jobs", () => {
        asked();
        return undefined;
      }),
    );
    renderOffice(<PropertyListScreen />, { role: "DEPUTY" });
    await screen.findByRole("link", { name: "국민대 앞 아파트" });
    expect(screen.queryByRole("button", { name: "담당자 변경" })).toBeNull();
    expect(screen.queryByRole("button", { name: "카테고리 변경" })).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });
});
