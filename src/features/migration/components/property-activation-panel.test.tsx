// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { buildMockBatch, resetMigrationState, migrationState } from "@/mocks/handlers/migration";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { executeImport, retryFailedImport } from "../api/migration.api";
import { sampleCsv } from "../model/import-guide";
import { PropertyActivationPanel } from "./property-activation-panel";
import { useImportExecutionOptions } from "./import-execution-options";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/import/302",
}));
let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMigrationState();
});
afterAll(() => stop());
const path = "/api/import-batches/302/property-activation";
const batch = buildMockBatch({ batchId: 302, targetType: "PROPERTY", status: "COMPLETED" }).detail;
const row = {
  propertyId: 11,
  name: "모의 상가",
  address: null,
  managingMembershipId: null,
  version: 4,
  registrationStage: "DRAFT",
  reason: "ADDRESS_REQUIRED",
};
const existing = {
  ...row,
  propertyId: 12,
  name: "모의 점포",
  address: "가상길 1",
  managingMembershipId: 2,
  reason: "READY",
};
const data = {
  defaultManagingMembershipId: 1,
  page: 0,
  size: 25,
  totalElements: 2,
  hasNext: false,
  draftCount: 2,
  activeCount: 0,
  items: [row, existing],
};
function open() {
  return renderOffice(<PropertyActivationPanel batch={batch} isLocked={false} />, {
    role: "OWNER",
  });
}
function Options({ retry = false, recovery = false }: { retry?: boolean; recovery?: boolean }) {
  const state = useImportExecutionOptions(302, true, retry, true, false, recovery);
  return (
    <>
      {state.options}
      <button disabled={!state.canRun}>실행 대상 {state.managingMembershipId ?? "미지정"}</button>
    </>
  );
}

it("대표 기본값을 바꾸고 실행·재처리에는 담당자와 확인한 버전만 전달한다", async () => {
  const user = userEvent.setup();
  const calls: string[] = [];
  server.use(
    http.get(path, () => HttpResponse.json(data)),
    http.post("/api/import-batches/302/:operation", ({ request, params }) => {
      calls.push(
        [
          params.operation,
          new URL(request.url).searchParams.get("managingMembershipId"),
          request.headers.get("If-Match"),
        ].join("/"),
      );
      return HttpResponse.json({ ...batch, status: "EXECUTING" });
    }),
  );
  renderOffice(<Options />, { role: "OWNER" });
  const picker = await screen.findByLabelText("가져올 매물의 기본 담당자");
  await waitFor(() => expect(picker).toHaveProperty("disabled", false));
  expect(picker).toHaveProperty("value", "1");
  await user.selectOptions(picker, "2");
  expect(screen.getByText("실행 대상 2")).not.toBeNull();
  await executeImport({ batchId: 302, version: 4, managingMembershipId: 2 });
  await retryFailedImport(302, 6, 2);
  expect(calls).toEqual(["execute/2/4", "retry-failed/2/6"]);
});

it("직원이 실행하면 담당자를 고르게 하지 않고 대표 또는 실행한 직원으로 정해진다고 알린다", async () => {
  renderOffice(<Options />, { role: "AGENT", canImport: true });
  expect(
    await screen.findByText(/가져온 매물의 담당자는 대표 또는 실행한 직원으로 정해집니다/),
  ).not.toBeNull();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "실행 대상 미지정" })).toHaveProperty(
      "disabled",
      false,
    ),
  );
  expect(screen.queryByLabelText("가져올 매물의 기본 담당자")).toBeNull();
  expect(screen.queryByText(/대표 \(/)).toBeNull();
});

it("중개보조원이 실행하면 담당자는 대표로 정해진다고 알리고 고르게 하지 않는다", async () => {
  renderOffice(<Options />, { role: "DEPUTY", canImport: true });
  expect(await screen.findByText("가져온 매물의 담당자는 대표로 정해집니다.")).not.toBeNull();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "실행 대상 미지정" })).toHaveProperty(
      "disabled",
      false,
    ),
  );
  expect(screen.queryByLabelText("가져올 매물의 기본 담당자")).toBeNull();
});

it("처음 담당자를 유지하는 서버의 다시 처리에서는 고른 때만 담당자를 보낸다", async () => {
  migrationState.sessions = true;
  const user = userEvent.setup();
  server.use(http.get(path, () => HttpResponse.json(data)));
  renderOffice(<Options retry />, { role: "OWNER" });
  const picker = await screen.findByLabelText("가져올 매물의 기본 담당자");
  await waitFor(() => expect(picker).toHaveProperty("disabled", false));
  expect(picker).toHaveProperty("value", "");
  expect(screen.getByText("실행 대상 미지정")).not.toBeNull();
  await user.selectOptions(picker, "2");
  expect(screen.getByText("실행 대상 2")).not.toBeNull();
  await user.selectOptions(picker, "");
  expect(screen.getByText("실행 대상 미지정")).not.toBeNull();
});

it("파일에 적힌 담당자를 찾지 못한 매물에는 기본 담당자를 넣지 않고 따로 고른 사람만 보낸다", async () => {
  const user = userEvent.setup();
  const bodies: { items: { propertyId: number; managingMembershipId?: number }[] }[] = [];
  const lost = {
    ...row,
    address: "가상길 9",
    managingMembershipId: null,
    // 서버는 이 줄의 reason을 READY로 둘 수 있다.
    reason: "READY",
    managerIssue: "MANAGER_NOT_FOUND",
  };
  server.use(
    http.get(path, () =>
      HttpResponse.json({ ...data, totalElements: 1, draftCount: 1, items: [lost] }),
    ),
    http.post(path, async ({ request }) => {
      const body = (await request.json()) as (typeof bodies)[number];
      bodies.push(body);
      return HttpResponse.json({
        confirmed: false,
        items: body.items.map(({ propertyId }) => ({ propertyId, status: "MANAGER_UNAVAILABLE" })),
      });
    }),
  );
  open();
  const check = await screen.findByRole("checkbox", { name: lost.name });
  expect(screen.queryByLabelText("담당자가 없는 매물에 지정할 담당자")).toBeNull();
  expect(screen.getByText(/파일에 적힌 담당자를 찾지 못했습니다/)).not.toBeNull();
  await user.click(check);
  await user.click(screen.getByRole("button", { name: "선택한 매물 미리보기" }));
  await waitFor(() => expect(bodies).toHaveLength(1));
  expect(bodies[0]?.items[0]).not.toHaveProperty("managingMembershipId");
  const picker = screen.getByLabelText("파일의 담당자를 찾지 못한 매물에 지정할 담당자");
  await waitFor(() => expect(picker).toHaveProperty("disabled", false));
  await user.selectOptions(picker, "2");
  await user.click(screen.getByRole("button", { name: "선택한 매물 미리보기" }));
  await waitFor(() => expect(bodies).toHaveLength(2));
  expect(bodies[1]?.items[0]?.managingMembershipId).toBe(2);
});

it("현재 페이지의 초안만 미리 보고 기존 담당자·주소를 보내지 않으며 통과한 행만 확정한다", async () => {
  const user = userEvent.setup();
  const bodies: unknown[] = [];
  let confirmed = false;
  server.use(
    http.get(path, () =>
      HttpResponse.json(
        confirmed
          ? {
              ...data,
              draftCount: 1,
              activeCount: 1,
              items: [
                { ...row, registrationStage: "ACTIVE", address: "모의길 2", reason: null },
                existing,
              ],
            }
          : data,
      ),
    ),
    http.post(path, async ({ request }) => {
      const body = (await request.json()) as { confirm: boolean };
      bodies.push(body);
      confirmed = body.confirm;
      return HttpResponse.json({
        confirmed,
        items: confirmed
          ? [{ propertyId: 11, status: "ACTIVATED", version: 5 }]
          : [
              { propertyId: 11, status: "READY", version: 4 },
              { propertyId: 12, status: "VERSION_CONFLICT", version: null },
            ],
      });
    }),
  );
  open();
  await user.click(
    await screen.findByRole("checkbox", { name: "이 페이지 임시저장 매물 전체 선택" }),
  );
  await user.type(screen.getByLabelText("모의 상가 주소"), "모의길 2");
  await user.click(screen.getByRole("button", { name: "선택한 매물 미리보기" }));
  const ready = { propertyId: 11, version: 4, address: "모의길 2", managingMembershipId: 1 };
  await user.click(await screen.findByRole("button", { name: "확인한 1건 활성 등록" }));
  await screen.findByText("활성 등록 1건 · 임시저장 1건");
  expect(bodies).toEqual([
    { confirm: false, items: [ready, { propertyId: 12, version: 4 }] },
    { confirm: true, items: [ready] },
  ]);
  expect(screen.queryByRole("checkbox", { name: "모의 상가" })).toBeNull();
});

it("편집 권한이 없는 매물은 담당자나 대표에게 요청하게 하고 선택에서 빼며 나머지는 그대로 등록한다", async () => {
  const user = userEvent.setup();
  const bodies: unknown[] = [];
  server.use(
    http.get(path, () => HttpResponse.json(data)),
    http.post(path, async ({ request }) => {
      const body = (await request.json()) as { confirm: boolean };
      bodies.push(body);
      return HttpResponse.json({
        confirmed: body.confirm,
        items: body.confirm
          ? [{ propertyId: 11, status: "ACTIVATED", version: 5, reason: null }]
          : [
              { propertyId: 11, status: "READY", version: 4, reason: null },
              {
                propertyId: 12,
                status: "MANAGER_UNAVAILABLE",
                version: null,
                reason: "EDIT_NOT_ALLOWED",
              },
            ],
      });
    }),
  );
  open();
  await user.click(
    await screen.findByRole("checkbox", { name: "이 페이지 임시저장 매물 전체 선택" }),
  );
  await user.type(screen.getByLabelText("모의 상가 주소"), "모의길 2");
  await user.click(screen.getByRole("button", { name: "선택한 매물 미리보기" }));
  expect(await screen.findByText(/담당자나 대표가 활성화해야 합니다/)).not.toBeNull();
  expect(await screen.findByText(/담당자: 이중개/)).not.toBeNull();
  expect(screen.queryByText("담당자 확인 필요")).toBeNull();
  expect(screen.getByRole("checkbox", { name: "모의 점포" })).toHaveProperty("checked", false);
  expect(screen.getByRole("checkbox", { name: "모의 상가" })).toHaveProperty("checked", true);
  await user.click(screen.getByRole("button", { name: "확인한 1건 활성 등록" }));
  await waitFor(() =>
    expect(bodies.at(-1)).toEqual({
      confirm: true,
      items: [{ propertyId: 11, version: 4, address: "모의길 2", managingMembershipId: 1 }],
    }),
  );
});

it("이유를 주지 않는 이전 서버의 담당자 문제는 지금 문구 그대로 보인다", async () => {
  const user = userEvent.setup();
  server.use(
    http.get(path, () => HttpResponse.json(data)),
    http.post(path, () =>
      HttpResponse.json({
        confirmed: false,
        items: [{ propertyId: 12, status: "MANAGER_UNAVAILABLE", version: null }],
      }),
    ),
  );
  open();
  await user.click(await screen.findByRole("checkbox", { name: "모의 점포" }));
  await user.click(screen.getByRole("button", { name: "선택한 매물 미리보기" }));
  expect(await screen.findByText("담당자 확인 필요")).not.toBeNull();
  expect(screen.getByRole("checkbox", { name: "모의 점포" })).toHaveProperty("checked", true);
});

it("404인 기존 서버에는 일괄 작업이나 자동 활성화 안내를 보이지 않는다", async () => {
  open();
  await screen.findByText(/매물 목록에서 가져온 매물/);
  expect(screen.queryByText(/활성 등록됩니다/)).toBeNull();
  expect(screen.queryByRole("button", { name: "선택한 매물 미리보기" })).toBeNull();
});

it("사무소 또는 권한이 다르면 명단을 요청하지 않는다", () => {
  const calls = vi.fn();
  server.use(
    http.get(path, () => {
      calls();
      return HttpResponse.json(data);
    }),
  );
  renderOffice(<PropertyActivationPanel batch={batch} isLocked={false} />, { role: "AGENT" });
  renderOffice(<PropertyActivationPanel batch={batch} isLocked={false} />, {
    role: "OWNER",
    context: { officeId: 15 },
  });
  expect(calls).not.toHaveBeenCalled();
});

it("가져오기 실행 중에는 월 잔여 횟수가 있어도 다른 실행을 막는다", async () => {
  const batch = migrationState.batches[0];
  if (!batch) throw new Error("합성 배치 누락");
  batch.detail.status = "EXECUTING";
  renderOffice(<Options />, { role: "OWNER" });
  await screen.findByText(/다른 가져오기 작업이 진행 중입니다/);
  expect(screen.getByText("실행 대상 미지정")).toHaveProperty("disabled", true);
});

it("샘플 CSV의 다섯 면적은 소수와 빈칸을 보존한다", () => {
  const [header, ...rows] = sampleCsv("PROPERTY")
    .trim()
    .split("\r\n")
    .map((line) => line.split(","));
  if (!header || !rows[1]) throw new Error("예시 데이터 누락");
  expect(header.slice(4, 9)).toEqual([
    "전용면적(㎡)",
    "공용면적(㎡)",
    "공급면적(㎡)",
    "대지면적(㎡)",
    "연면적(㎡)",
  ]);
  expect(rows.every((row) => row.length === header.length)).toBe(true);
  expect(rows[1].slice(4, 9)).toEqual(["59.9", "", "", "", ""]);
});

it("미리보기를 다시 요청해 실패하면 이전 결과로 확정할 수 없다", async () => {
  const user = userEvent.setup();
  const bodies: unknown[] = [];
  let confirmed = false;
  server.use(
    http.get(path, () =>
      HttpResponse.json(
        confirmed
          ? {
              ...data,
              draftCount: 1,
              activeCount: 1,
              items: [
                { ...row, registrationStage: "ACTIVE", address: "모의길 2", reason: null },
                existing,
              ],
            }
          : data,
      ),
    ),
    http.post(path, async ({ request }) => {
      const body = (await request.json()) as { confirm: boolean };
      if (bodies.length) return HttpResponse.error();
      bodies.push(body);
      confirmed = body.confirm;
      return HttpResponse.json({
        confirmed,
        items: confirmed
          ? [{ propertyId: 11, status: "ACTIVATED", version: 5 }]
          : [
              { propertyId: 11, status: "READY", version: 4 },
              { propertyId: 12, status: "VERSION_CONFLICT", version: null },
            ],
      });
    }),
  );
  open();
  await user.click(
    await screen.findByRole("checkbox", { name: "이 페이지 임시저장 매물 전체 선택" }),
  );
  await user.type(screen.getByLabelText("모의 상가 주소"), "모의길 2");
  await user.click(screen.getByRole("button", { name: "선택한 매물 미리보기" }));
  await screen.findByRole("button", { name: "확인한 1건 활성 등록" });
  await user.click(screen.getByRole("button", { name: "선택한 매물 미리보기" }));
  await screen.findByText(/미리보기를 확인하지 못했습니다/);
  expect(screen.queryByRole("button", { name: "확인한 1건 활성 등록" })).toBeNull();
});

it("회수본의 담당자는 기본 대표로 미리 고르지 않고 대표가 직접 선택해야 한다", async () => {
  server.use(http.get(path, () => HttpResponse.json(data)));
  const user = userEvent.setup();
  renderOffice(<Options recovery />, { role: "OWNER" });
  const picker = await screen.findByLabelText("가져올 매물의 기본 담당자");
  await waitFor(() => expect(picker).toHaveProperty("disabled", false));
  expect(picker).toHaveProperty("value", "");
  expect(screen.getByText("실행 대상 미지정")).toHaveProperty("disabled", true);
  await user.selectOptions(picker, "2");
  expect(screen.getByText("실행 대상 2")).toHaveProperty("disabled", false);
  await user.selectOptions(picker, "");
  expect(screen.getByText("실행 대상 미지정")).toHaveProperty("disabled", true);
  await user.selectOptions(picker, "1");
  expect(screen.getByText("실행 대상 1")).toHaveProperty("disabled", false);
});
it("회수본 담당자 확인이 필요하면 직원에게 기본 담당 실행을 허용하지 않는다", async () => {
  renderOffice(<Options recovery />, { role: "AGENT", canImport: true });
  expect(await screen.findByText(/대표가 담당자를 직접 선택/)).not.toBeNull();
  expect(screen.getByText("실행 대상 미지정")).toHaveProperty("disabled", true);
  expect(screen.queryByLabelText("가져올 매물의 기본 담당자")).toBeNull();
});

it("서버가 되돌릴 수 있다고 답한 매물만 확인을 거쳐 임시저장으로 돌린다", async () => {
  const user = userEvent.setup();
  const active = { registrationStage: "ACTIVE", reason: null, address: "가상길 1" };
  const items = [
    { ...row, ...active, undoable: true },
    { ...row, ...active, propertyId: 12, name: "모의 점포", undoable: true },
    { ...row, ...active, propertyId: 13, name: "고친 매물", undoable: false },
  ];
  const sent: unknown[] = [];
  server.use(
    http.get(path, () =>
      HttpResponse.json({ ...data, totalElements: 3, draftCount: 0, activeCount: 3, items }),
    ),
    http.post(`${path}/undo`, async ({ request }) => {
      sent.push(await request.json());
      return HttpResponse.json({
        confirmed: true,
        items: [
          { propertyId: 11, status: "RESTORED", version: 5, reason: null },
          { propertyId: 12, status: "IN_USE", version: 4, reason: null },
        ],
      });
    }),
  );
  open();
  await user.click(await screen.findByRole("checkbox", { name: "모의 상가 되돌리기" }));
  await user.click(screen.getByRole("checkbox", { name: "모의 점포 되돌리기" }));
  expect(screen.queryByRole("checkbox", { name: "고친 매물 되돌리기" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "선택한 2건 임시저장으로 되돌리기" }));
  expect(sent).toEqual([]);
  await user.click(screen.getByRole("button", { name: "되돌리기" }));
  expect(await screen.findByText("1건을 임시저장으로 되돌렸습니다.")).not.toBeNull();
  expect(screen.getByText(/모의 점포: 방문이나 계약/)).not.toBeNull();
  expect(sent).toEqual([
    {
      confirm: true,
      items: [
        { propertyId: 11, version: 4 },
        { propertyId: 12, version: 4 },
      ],
    },
  ]);
});

it("되돌리기를 알리지 않는 서버에서는 되돌리기가 보이지 않는다", async () => {
  server.use(
    http.get(path, () =>
      HttpResponse.json({
        ...data,
        totalElements: 1,
        draftCount: 0,
        activeCount: 1,
        items: [{ ...existing, registrationStage: "ACTIVE", reason: null }],
      }),
    ),
  );
  open();
  await screen.findByText("모의 점포");
  expect(screen.queryByRole("region", { name: "활성 등록 되돌리기" })).toBeNull();
});
