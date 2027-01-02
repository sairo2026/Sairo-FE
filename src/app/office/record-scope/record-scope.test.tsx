// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ContractDetailScreen } from "@/features/contract/components/contract-detail-screen";
import { CustomerDetailScreen } from "@/features/customer/components/customer-detail-screen";
import {
  CustomerCreateScreen,
  CustomerEditScreen,
} from "@/features/customer/components/customer-form-screen";
import { CustomerMergeScreen } from "@/features/customer/components/customer-merge-screen";
import { TaskDialog } from "@/features/home/components/task-dialog";
import { ExportsScreen } from "@/features/migration/components/exports-screen";
import { OfficeInfoScreen } from "@/features/office/components/office-info-screen";
import { RecordScopeScreen } from "@/features/office/components/record-scope-screen";
import { PropertyDetailScreen } from "@/features/property/components/property-detail-screen";
import { launchAvailabilityFixture } from "@/mocks/handlers";
import {
  buildMockContract,
  resetMockContractState,
  setMockContractState,
} from "@/mocks/handlers/contract";
import {
  getMockCustomerState,
  resetMockCustomerState,
  setMockCustomerState,
} from "@/mocks/handlers/customer";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import { setMockRecordScope } from "@/mocks/handlers/record-scope";
import { buildMockTask, resetMockWorkState, setMockWorkState } from "@/mocks/handlers/work";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { workFeaturesKey } from "@/shared/session/work-features";
import { renderOffice } from "@/shared/testing/office-render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/customers/302",
  useSearchParams: () => new URLSearchParams(),
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockWorkFeatures();
  resetMockContractState();
  resetMockCustomerState();
  resetMockPropertyState();
  resetMockWorkState();
  setMockRecordScope(null);
});

afterAll(() => stopServer());

const ME = { membershipId: 2, name: "이중개" };
const VIEW_ONLY = "공유받은 기록이라 보기만 할 수 있습니다";
const RESTRICTED =
  "지금은 사무소가 정한 업무 범위에서 쓸 수 없는 기능입니다. 대표에게 확인해 주세요.";

/** 업무 범위를 좁힌 사무소. 2번 중개사는 301번 고객을 담당하고 302번 고객을 공유받았다. */
function narrow(canEdit = false) {
  setMockWorkFeatures({ recordScope: true });
  setMockRecordScope({
    shares: {
      "CUSTOMER:302": [{ ...ME, canEdit }],
      "TASK:71": [{ ...ME, canEdit }],
    },
  });
}

/** 임대인은 볼 수 있는 301번 고객, 임차인은 볼 수 없는 999번 고객과 이어진 계약. */
function linkContractParties() {
  const party = { sequenceNo: 1, phone: null };
  setMockContractState({
    contracts: [
      buildMockContract({
        contractId: 9101,
        sellerLandlordParties: [{ ...party, partyId: 1, name: "박임대", customerId: 301 }],
        buyerTenantParties: [{ ...party, partyId: 2, name: "최임차", customerId: 999 }],
      }),
    ],
  });
}

async function findCustomerHeading() {
  return screen.findByRole("heading", { name: "김수요" });
}

describe("기능이 없거나 꺼진 서버", () => {
  it.each([null, { recordScope: false }])(
    "직원 화면과 병합 안내가 지금과 같고 추가 조회를 하지 않는다 (%o)",
    async (features) => {
      let probes = 0;
      server.use(
        http.get("/api/exports/allowed-tables", () => {
          probes += 1;
          return undefined;
        }),
      );
      setMockWorkFeatures(features);
      const detail = renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
      await findCustomerHeading();
      expect(await screen.findByRole("link", { name: "수정" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "오입력 삭제" })).toBeTruthy();
      expect(screen.queryByText(new RegExp(VIEW_ONLY))).toBeNull();
      expect(probes).toBe(0);
      detail.unmount();

      renderOffice(<CustomerMergeScreen primaryId={301} mergedId={302} />, { role: "OWNER" });
      await screen.findByRole("heading", { name: "고객 병합" });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByText(/공동 담당자는 고객 A로 옮겨지지 않습니다/)).toBeNull();
    },
  );

  it("계약 당사자의 고객 링크를 지금처럼 모두 걸고 볼 수 있는지 따로 묻지 않는다", async () => {
    let lookups = 0;
    server.use(
      http.get("/api/work/lookup", () => {
        lookups += 1;
        return HttpResponse.json({ items: [] });
      }),
    );
    setMockWorkFeatures({ recordScope: false });
    linkContractParties();
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "AGENT" });
    expect(await screen.findAllByRole("link", { name: "고객 보기" })).toHaveLength(2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getAllByRole("link", { name: "고객 보기" })).toHaveLength(2);
    expect(lookups).toBe(0);
  });

  it("사무소 정보에 업무 범위 링크를 두지 않는다", async () => {
    setMockWorkFeatures({ recordScope: false });
    renderOffice(<OfficeInfoScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "사무소 종료" });
    expect(screen.queryByRole("link", { name: "직원 업무 범위" })).toBeNull();
  });
});

describe("대표", () => {
  it("범위를 고르면 보기·수정·내보내기가 어떻게 달라지는지 보고, 저장할 수 없다는 점을 안다", async () => {
    const user = userEvent.setup();
    const writes: string[] = [];
    server.events.on("request:start", ({ request }) => {
      if (request.method !== "GET") writes.push(request.url);
    });
    setMockWorkFeatures({ recordScope: true });
    renderOffice(<RecordScopeScreen />, { role: "OWNER" });
    expect(screen.getByText(/여기서 범위를 골라도 저장되지 않으며/)).toBeTruthy();
    for (const name of ["보기", "수정", "내보내기·가져오기"]) {
      expect(screen.getByRole("heading", { name })).toBeTruthy();
    }
    expect(screen.getByText("지금은 직원이 내보내기와 가져오기를 쓸 수 없습니다.")).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "사무소 전체" }));
    expect(screen.getByText(/^사무소의 고객·매물·계약·방문·업무를 모두 봅니다\.$/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /저장/ })).toBeNull();
    expect(writes).toEqual([]);
    server.events.removeAllListeners();
  });

  it("사무소 정보에서 업무 범위 화면으로 갈 수 있다", async () => {
    setMockWorkFeatures({ recordScope: true });
    renderOffice(<OfficeInfoScreen />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: "직원 업무 범위" });
    expect(link.getAttribute("href")).toBe("/office/record-scope");
  });

  it("고객을 병합할 때 공유가 옮겨지지 않는다고 안내한다", async () => {
    setMockWorkFeatures({ recordScope: true });
    renderOffice(<CustomerMergeScreen primaryId={301} mergedId={302} />, { role: "OWNER" });
    expect(
      await screen.findByText(/고객 B의 공동 담당자는 고객 A로 옮겨지지 않습니다/),
    ).toBeTruthy();
  });

  it("공동 담당자마다 수정 허용을 정해 함께 저장한다", async () => {
    const user = userEvent.setup();
    let body: unknown;
    let shares = [{ ...ME, canEdit: false }];
    setMockWorkFeatures({ recordScope: true });
    server.use(
      http.get("/api/public/launch-availability", () =>
        HttpResponse.json({ ...launchAvailabilityFixture, workSharingAvailable: true }),
      ),
      http.get("/api/work/lookup", () =>
        HttpResponse.json({
          items: [{ targetType: "CUSTOMER", targetId: 302, sharedMembers: shares }],
        }),
      ),
      http.put("/api/work/shares/CUSTOMER/302", async ({ request }) => {
        body = await request.json();
        shares = [{ ...ME, canEdit: true }];
        return HttpResponse.json({
          targetType: "CUSTOMER",
          targetId: 302,
          members: shares,
          editableMembershipIds: [2],
        });
      }),
    );
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "공동 담당자 보기" }));
    expect(await screen.findByText("현재 공동 담당자 · 이중개(보기만)")).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "이중개 수정 허용" }));
    await user.click(screen.getByRole("button", { name: "공동 담당자 저장" }));
    expect(await screen.findByText("현재 공동 담당자 · 이중개(수정 가능)")).toBeTruthy();
    expect(body).toEqual({
      expectedMembershipIds: [2],
      membershipIds: [2],
      editableMembershipIds: [2],
    });
  });
});

describe("담당자만 고칠 수 있는 서버의 중개사", () => {
  const OTHERS = "다른 직원이 담당하는 기록이라 보기만 할 수 있습니다";

  function assignedOnly(shares: { membershipId: number; name: string }[] = []) {
    setMockWorkFeatures({ assignedEditOnly: true });
    server.use(
      http.get("/api/memberships/me", () =>
        HttpResponse.json({
          membershipId: 2,
          officeId: 12,
          officeName: "사이로 공인중개사사무소",
          role: "AGENT",
          status: "APPROVED",
          requestSource: "REQUEST",
          createdAt: "2026-11-10T09:00:00+09:00",
          updatedAt: "2026-11-10T09:00:00+09:00",
          version: 1,
        }),
      ),
      http.get("/api/work/lookup", () =>
        HttpResponse.json({
          items: [{ targetType: "CUSTOMER", targetId: 302, sharedMembers: shares }],
        }),
      ),
    );
  }

  it("담당하는 고객은 지금처럼 수정하고 보관한다", async () => {
    assignedOnly();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await findCustomerHeading();
    expect(await screen.findByRole("link", { name: "수정" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "보관" })).toBeTruthy();
  });

  it("다른 직원이 담당하는 고객은 볼 수 있지만 수정과 삭제 단추를 숨기고 이유를 알린다", async () => {
    assignedOnly();
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    expect(await screen.findByText(new RegExp(OTHERS))).toBeTruthy();
    expect(screen.queryByRole("link", { name: "수정" })).toBeNull();
    expect(screen.queryByRole("button", { name: "오입력 삭제" })).toBeNull();
  });

  it("공유받은 고객은 내용만 고칠 수 있다", async () => {
    assignedOnly([ME]);
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    expect(await screen.findByText(/내용만 수정할 수 있습니다/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "수정" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "오입력 삭제" })).toBeNull();
  });

  it("대표는 담당과 관계없이 모두 고친다", async () => {
    assignedOnly();
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "OWNER" });
    await findCustomerHeading();
    expect(await screen.findByRole("link", { name: "수정" })).toBeTruthy();
    expect(screen.queryByText(new RegExp(OTHERS))).toBeNull();
  });
});

describe("기능 정보를 다시 받지 못할 때", () => {
  it("제한이 없다고 확인한 뒤에는 재조회가 실패해도 수정 단추를 숨기지 않는다", async () => {
    setMockWorkFeatures({ recordScope: false });
    const { queryClient } = renderOffice(<CustomerDetailScreen customerId={302} />, {
      role: "AGENT",
    });
    await findCustomerHeading();
    expect(await screen.findByRole("link", { name: "수정" })).toBeTruthy();
    let failures = 0;
    server.use(
      http.get("/api/work/features", () => {
        failures += 1;
        return HttpResponse.json({ code: "INTERNAL_ERROR", message: "오류" }, { status: 500 });
      }),
    );
    await act(() => queryClient.refetchQueries({ queryKey: workFeaturesKey }));
    expect(failures).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "수정" })).toBeTruthy();
    expect(screen.queryByText(/수정 권한을 확인하지 못해/)).toBeNull();
  });

  it("한 번도 확인하지 못해도 새 업무는 만들 수 있고 서버 판단에 맡긴다", async () => {
    server.use(
      http.get("/api/work/features", () =>
        HttpResponse.json({ code: "INTERNAL_ERROR", message: "오류" }, { status: 500 }),
      ),
    );
    renderOffice(<TaskDialog isOpen task={null} onClose={() => undefined} />, { role: "AGENT" });
    const dialog = await screen.findByRole("dialog", { name: "오늘의 업무 생성" });
    expect(await within(dialog).findByRole("button", { name: "업무 생성" })).toBeTruthy();
    expect(within(dialog).queryByText(/수정 권한을 확인하지 못해/)).toBeNull();
  });
});

describe("범위를 좁힌 사무소의 중개사", () => {
  it("담당하는 고객은 지금처럼 수정하고 보관한다", async () => {
    narrow();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await findCustomerHeading();
    expect(await screen.findByRole("link", { name: "수정" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "보관" })).toBeTruthy();
    expect(screen.queryByText(new RegExp(VIEW_ONLY))).toBeNull();
  });

  it("보기만 공유받은 고객에서는 수정과 삭제 단추를 숨기고 이유를 알린다", async () => {
    narrow();
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    expect(await screen.findByText(new RegExp(VIEW_ONLY))).toBeTruthy();
    expect(screen.queryByRole("link", { name: "수정" })).toBeNull();
    expect(screen.queryByRole("button", { name: "오입력 삭제" })).toBeNull();
  });

  it("수정이 허용된 공유 고객은 고칠 수 있지만 담당자 변경과 삭제는 할 수 없다", async () => {
    narrow(true);
    const detail = renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    expect(await screen.findByText(/내용만 수정할 수 있습니다/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "수정" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "오입력 삭제" })).toBeNull();
    detail.unmount();

    renderOffice(<CustomerEditScreen customerId={302} />, { role: "AGENT" });
    await waitFor(() =>
      expect((screen.getByLabelText(/담당자/) as HTMLSelectElement).disabled).toBe(true),
    );
    expect(screen.getByRole("button", { name: "저장" })).toBeTruthy();
  });

  it("주소로 바로 열어도 수정 권한이 없으면 입력 화면을 열지 않는다", async () => {
    narrow();
    renderOffice(<CustomerEditScreen customerId={302} />, { role: "AGENT" });
    expect(await screen.findByText(new RegExp(VIEW_ONLY))).toBeTruthy();
    expect(screen.queryByRole("button", { name: "저장" })).toBeNull();
    expect(screen.getByRole("link", { name: "상세로 돌아가기" })).toBeTruthy();
  });

  it("수정하는 동안 권한이 사라져 서버가 거절하면 입력을 두고 이유를 알린다", async () => {
    const user = userEvent.setup();
    narrow(true);
    renderOffice(<CustomerEditScreen customerId={302} />, { role: "AGENT" });
    const memo = await screen.findByLabelText("업무 메모");
    await user.type(memo, " 추가 내용");
    server.use(
      http.patch("/api/customers/302", () =>
        HttpResponse.json({ code: "RESOURCE_NOT_FOUND", message: "없음" }, { status: 404 }),
      ),
    );
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(
      await screen.findByText(/수정 권한이 없거나 더 이상 볼 수 없는 기록이라 저장하지 않았습니다/),
    ).toBeTruthy();
    expect(screen.getByLabelText("업무 메모")).toBe(memo);
    expect((memo as HTMLTextAreaElement).value).toContain("추가 내용");
  });

  it.each(["/api/work/features", "/api/exports/allowed-tables"])(
    "%s 응답이 지연되거나 실패해도 직원의 편집 화면을 열지 않고 재조회한다",
    async (path) => {
      const user = userEvent.setup();
      narrow();
      let release!: () => void;
      const waiting = new Promise<void>((resolve) => {
        release = resolve;
      });
      let fail = true;
      server.use(
        http.get(path, async () => {
          await waiting;
          return fail
            ? HttpResponse.json({ code: "INTERNAL_ERROR", message: "오류" }, { status: 503 })
            : undefined;
        }),
      );
      renderOffice(<CustomerEditScreen customerId={302} />, { role: "AGENT" });
      await screen.findByText("수정 권한을 확인하는 중입니다.");
      expect(screen.queryByLabelText("업무 메모")).toBeNull();
      release();
      const retry = await screen.findByRole("button", { name: "권한 다시 확인" });
      expect(screen.queryByRole("button", { name: "저장" })).toBeNull();
      fail = false;
      await user.click(retry);
      expect(await screen.findByText(new RegExp(VIEW_ONLY))).toBeTruthy();
      expect(screen.queryByLabelText("업무 메모")).toBeNull();
    },
  );

  it("설정이 꺼져 있어도 직원 본인의 적용 범위를 우선하고 내보내기 권한을 대신 쓰지 않는다", async () => {
    narrow();
    let probes = 0;
    server.use(
      http.get("/api/work/features", () =>
        HttpResponse.json({ recordScope: false, myRecordScope: "ASSIGNED_AND_SHARED" }),
      ),
      http.get("/api/exports/allowed-tables", () => {
        probes++;
        return HttpResponse.json({ tables: [] });
      }),
    );
    renderOffice(<CustomerEditScreen customerId={302} />, { role: "AGENT" });
    expect(await screen.findByText(new RegExp(VIEW_ONLY))).toBeTruthy();
    expect(probes).toBe(0);
    expect(screen.queryByLabelText("업무 메모")).toBeNull();
  });

  it.each([403, 200])("일반 오류 또는 잘못된 범위 응답 %s로는 수정할 수 없다", async (status) => {
    narrow();
    server.use(
      http.get("/api/exports/allowed-tables", () =>
        HttpResponse.json(status === 403 ? { code: "FORBIDDEN", message: "거절" } : {}, { status }),
      ),
    );
    renderOffice(<CustomerEditScreen customerId={302} />, { role: "AGENT" });
    expect(await screen.findByRole("button", { name: "권한 다시 확인" })).toBeTruthy();
    expect(screen.queryByLabelText("업무 메모")).toBeNull();
  });

  it("공유 허용을 확인한 뒤 재조회에 실패하면 이전 수정 권한을 거둔다", async () => {
    narrow(true);
    const { queryClient } = renderOffice(<CustomerDetailScreen customerId={302} />, {
      role: "AGENT",
    });
    expect(await screen.findByRole("link", { name: "수정" })).toBeTruthy();
    server.use(
      http.get("/api/work/lookup", () =>
        HttpResponse.json({ code: "FORBIDDEN", message: "거절" }, { status: 403 }),
      ),
    );
    await queryClient.invalidateQueries({ queryKey: ["work-shares"] });
    expect(await screen.findByRole("button", { name: "권한 다시 확인" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "수정" })).toBeNull();
  });

  it("권한 조회에 실패하면 수정 단추를 숨기고 다시 확인할 수 있다", async () => {
    const user = userEvent.setup();
    narrow(true);
    let fail = true;
    server.use(
      http.get("/api/work/lookup", () =>
        fail
          ? HttpResponse.json({ code: "INTERNAL_ERROR", message: "오류" }, { status: 500 })
          : undefined,
      ),
    );
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    const retry = await screen.findByRole("button", { name: "권한 다시 확인" });
    expect(screen.queryByRole("link", { name: "수정" })).toBeNull();
    fail = false;
    await user.click(retry);
    expect(await screen.findByRole("link", { name: "수정" })).toBeTruthy();
  });

  it("볼 수 없는 매물은 서버가 준 표시만 보이고 열거나 관계를 고칠 수 없다", async () => {
    const user = userEvent.setup();
    narrow();
    setMockCustomerState({
      customers: getMockCustomerState().customers.map((customer) => ({
        ...customer,
        relatedProperties: customer.relatedProperties
          .filter((item) => item.role === "OWNER")
          .map((item) => ({ ...item, propertyName: "권한 없는 매물" })),
      })),
    });
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await user.click(await screen.findByRole("tab", { name: "관련 매물" }));
    const panel = await screen.findByRole("tabpanel", { name: "관련 매물" });
    expect(within(panel).getByText("권한 없는 매물")).toBeTruthy();
    expect(within(panel).queryByRole("link", { name: "권한 없는 매물" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: /종료일·메모 수정/ })).toBeNull();
  });

  it("업무를 저장할 때 가려진 고객은 요청에 넣지 않고 다른 연결은 그대로 보낸다", async () => {
    const user = userEvent.setup();
    narrow();
    const task = buildMockTask({
      taskId: 70,
      title: "잔금 확인",
      relatedCustomerId: 999,
      relatedCustomerName: "권한 없는 고객",
      relatedPropertyId: 501,
      relatedPropertyName: "국민대 앞 아파트",
    });
    setMockWorkState({ tasks: [task] });
    let body: Record<string, unknown> | undefined;
    server.use(
      http.patch("/api/tasks/70", async ({ request }) => {
        body = (await request.clone().json()) as Record<string, unknown>;
        return undefined;
      }),
    );
    renderOffice(<TaskDialog task={task} isOpen onClose={vi.fn()} />, { role: "AGENT" });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/지금 연결은 그대로 유지됩니다/)).toBeTruthy();
    await waitFor(() =>
      expect(
        (within(dialog).getByRole("button", { name: "저장" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    await user.type(within(dialog).getByLabelText(/할 일 제목/), " 다시");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).not.toHaveProperty("relatedCustomerId");
    expect(body?.relatedPropertyId).toBe(501);
    expect(JSON.stringify(body)).not.toContain("권한 없는");
  });

  it("보기만 공유받은 업무에는 저장·완료·삭제 단추가 없다", async () => {
    narrow();
    const task = buildMockTask({ taskId: 71, assigneeMembershipId: 1, assigneeName: "김대표" });
    renderOffice(<TaskDialog task={task} isOpen onClose={vi.fn()} />, { role: "AGENT" });
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(new RegExp(VIEW_ONLY))).toBeTruthy();
    for (const name of ["저장", "완료 처리", "삭제"]) {
      expect(within(dialog).queryByRole("button", { name })).toBeNull();
    }
  });

  it("공유받지 않은 매물에서는 수정·보관·계약 등록 단추를 숨긴다", async () => {
    narrow();
    server.use(
      http.get("/api/memberships/me", () =>
        HttpResponse.json({
          membershipId: 77,
          officeId: 12,
          officeName: "사이로 공인중개사사무소",
          role: "AGENT",
          status: "APPROVED",
          requestSource: "REQUEST",
          createdAt: "2026-11-10T09:00:00+09:00",
          updatedAt: "2026-11-10T09:00:00+09:00",
          version: 1,
        }),
      ),
    );
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "AGENT" });
    expect(await screen.findByText(new RegExp(VIEW_ONLY))).toBeTruthy();
    expect(screen.queryByRole("link", { name: "수정" })).toBeNull();
    expect(screen.queryByRole("link", { name: "계약 등록" })).toBeNull();
    expect(screen.queryByRole("button", { name: "더보기" })).toBeNull();
  });

  it("담당하는 계약의 당사자 이름은 모두 보이고 볼 수 있는 고객에만 상세 링크를 건다", async () => {
    setMockWorkFeatures({ recordScope: true });
    setMockRecordScope({ shares: {}, hidden: ["CUSTOMER:999"] });
    linkContractParties();
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "AGENT" });
    const link = await screen.findByRole("link", { name: "고객 보기" });
    expect(link.getAttribute("href")).toBe("/customers/301");
    expect(screen.getByText("박임대")).toBeTruthy();
    expect(screen.getByText("최임차")).toBeTruthy();
  });

  it("고객을 볼 수 있는지 확인하지 못하면 당사자 이름만 보이고 링크를 걸지 않는다", async () => {
    setMockWorkFeatures({ recordScope: true });
    setMockRecordScope({ shares: {} });
    linkContractParties();
    let lookups = 0;
    server.use(
      http.get("/api/work/lookup", () => {
        lookups += 1;
        return HttpResponse.json({ code: "INVALID_REQUEST", message: "오류" }, { status: 400 });
      }),
    );
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "AGENT" });
    expect(await screen.findByText("최임차")).toBeTruthy();
    await waitFor(() => expect(lookups).toBeGreaterThan(0));
    expect(screen.queryByRole("link", { name: "고객 보기" })).toBeNull();
  });

  it("내보내기 화면을 열면 만들기 단추 대신 막힌 이유를 보여 준다", async () => {
    narrow();
    renderOffice(<ExportsScreen />, { role: "AGENT" });
    expect(await screen.findByText(RESTRICTED)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "내보내기 만들기" })).toBeNull();
  });

  it("볼 수 없는 고객과 겹치면 누구인지 알리지 않고 대표에게 확인하라고 안내한다", async () => {
    const user = userEvent.setup();
    narrow();
    server.use(
      http.post("/api/customers/duplicate-candidates", () =>
        HttpResponse.json({
          items: [],
          otherManagerOverlap: true,
          overlapMessage: "다른 담당자의 기록과 겹침, 대표에게 확인",
        }),
      ),
    );
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await user.type(await screen.findByLabelText(/^이름/), "홍길동");
    await user.type(screen.getByLabelText("연락처"), "010-0000-0000");
    expect(
      await screen.findByText(/다른 담당자의 기록과 겹칩니다/, undefined, { timeout: 4000 }),
    ).toBeTruthy();
  });
});

describe("중개보조원", () => {
  it("업무 범위 설정 화면을 볼 수 없다", () => {
    setMockWorkFeatures({ recordScope: true });
    renderOffice(<RecordScopeScreen />, { role: "DEPUTY" });
    expect(screen.getByText("접근 권한이 없습니다")).toBeTruthy();
  });

  it("본인 업무 창은 기능이 켜져도 지금과 같고 범위를 따로 묻지 않는다", async () => {
    let probes = 0;
    server.use(
      http.get("/api/exports/allowed-tables", () => {
        probes += 1;
        return undefined;
      }),
    );
    narrow();
    const task = buildMockTask({ taskId: 72 });
    renderOffice(<TaskDialog task={task} isOpen onClose={vi.fn()} />, { role: "DEPUTY" });
    const dialog = await screen.findByRole("dialog");
    await new Promise((resolve) => setTimeout(resolve, 50));
    for (const name of ["저장", "완료 처리", "삭제"]) {
      expect(within(dialog).getByRole("button", { name })).toBeTruthy();
    }
    expect(probes).toBe(0);
  });
});
