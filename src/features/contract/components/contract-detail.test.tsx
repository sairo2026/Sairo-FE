// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import {
  buildMockContract,
  getMockContractState,
  resetMockContractState,
  setMockContractState,
} from "@/mocks/handlers/contract";
import { server, startMockServer } from "@/mocks/server";
import { CONTRACT_SEARCH_SIZE } from "./contract-combobox";
import { renderOffice } from "@/shared/testing/office-render";
import { listRevisions } from "../api/contract.api";
import { describeRevisionChanges } from "./contract-history";
import { ContractDetailScreen } from "./contract-detail-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/contracts/9101",
  useSearchParams: () => new URLSearchParams(),
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockContractState();
});

afterAll(() => stopServer());

type User = ReturnType<typeof userEvent.setup>;

async function openStatusDialog(user: User) {
  await user.click(await screen.findByRole("button", { name: "계약 상태 변경" }));
  return screen.findByRole("dialog");
}

function fillEffective(dialog: HTMLElement, label = "실제 효력") {
  fireEvent.change(within(dialog).getByLabelText(`${label} 날짜`, { exact: false }), {
    target: { value: "2026-11-09" },
  });
  fireEvent.change(within(dialog).getByLabelText(`${label} 시간`, { exact: false }), {
    target: { value: "10:00" },
  });
}

describe("계약 상세 세 가지 상태", () => {
  it("계약에 공개된 당사자 번호는 복사하고 가려진 번호는 연결하지 않는다", async () => {
    setMockContractState({
      contracts: [
        buildMockContract({
          contractId: 9621,
          sellerLandlordParties: [
            {
              partyId: 1,
              sequenceNo: 1,
              name: "예시 임대인",
              phone: "+1 202 555 0135",
              customerId: null,
            },
          ],
          buyerTenantParties: [
            {
              partyId: 2,
              sequenceNo: 1,
              name: "예시 임차인",
              phone: "010-****-****",
              customerId: null,
            },
          ],
        }),
      ],
    });
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    try {
      renderOffice(<ContractDetailScreen contractId={9621} />, { role: "OWNER" });
      await screen.findByRole("heading", { name: "계약 당사자" });
      expect(screen.getByRole("link", { name: "예시 임대인님께 전화" }).getAttribute("href")).toBe(
        "tel:+12025550135",
      );
      expect(write).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "예시 임대인님 번호 복사" }));
      expect(write).toHaveBeenCalledWith("+12025550135");
      expect(screen.queryByRole("button", { name: "예시 임차인님 번호 복사" })).toBeNull();
      expect(screen.queryByRole("link", { name: "예시 임차인님께 전화" })).toBeNull();
    } finally {
      write.mockRestore();
    }
  });

  it("로딩 뒤 계약 상태·임대기간·잔금 상태를 따로 보여준다", async () => {
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    expect(document.querySelector("[aria-busy=true]")).not.toBeNull();
    const tracks = await screen.findByRole("list", { name: "계약 세 가지 상태" });
    expect(within(tracks).getByText("체결")).not.toBeNull();
    expect(within(tracks).getByText("기간 중")).not.toBeNull();
    expect(within(tracks).getByText("예정")).not.toBeNull();
    expect(
      screen.getByText("임대기간 상태는 날짜에 따라 자동으로 바뀌고, 계약 상태는 바꾸지 않습니다."),
    ).not.toBeNull();
    expect(await screen.findByRole("link", { name: "재계약" })).not.toBeNull();
    // 체결·만기 전 계약에는 지금 할 일 카드가 없다.
    expect(screen.queryByRole("heading", { name: /지금 할 일/ })).toBeNull();
  });

  it("제출하지 않은 후속업무가 있으면 후속업무 메뉴에 건수를 보이고 없으면 숨긴다", async () => {
    setMockContractState({
      contracts: [
        buildMockContract({ contractId: 9601, openFollowupTaskCount: 2 }),
        buildMockContract({ contractId: 9602 }),
      ],
    });
    const first = renderOffice(<ContractDetailScreen contractId={9601} />, { role: "OWNER" });
    expect(await screen.findByLabelText("제출하지 않은 후속업무 2건")).not.toBeNull();
    first.unmount();
    renderOffice(<ContractDetailScreen contractId={9602} />, { role: "OWNER" });
    await screen.findByRole("list", { name: "계약 세 가지 상태" });
    expect(screen.queryByLabelText(/제출하지 않은 후속업무/)).toBeNull();
  });

  it("매매는 임대기간 상태가 없고 재계약 버튼도 없다", async () => {
    setMockContractState({
      contracts: [
        buildMockContract({
          contractId: 9500,
          dealType: "SALE",
          leasePeriodStatus: null,
          salePrice: 900_000_000,
          depositAmount: null,
          leaseStartDate: null,
          leaseEndDate: null,
        }),
      ],
    });
    renderOffice(<ContractDetailScreen contractId={9500} />, { role: "OWNER" });
    const tracks = await screen.findByRole("list", { name: "계약 세 가지 상태" });
    expect(within(tracks).getByText("해당 없음")).not.toBeNull();
    expect(screen.queryByRole("link", { name: "재계약" })).toBeNull();
    expect(screen.getByText("900,000,000원")).not.toBeNull();
  });

  it("만기가 지난 임대기간은 확인 필요로 표시하되 계약 상태는 체결 그대로다", async () => {
    setMockContractState({
      contracts: [
        buildMockContract({ contractId: 9501, leasePeriodStatus: "MATURITY_CONFIRMATION_NEEDED" }),
      ],
    });
    renderOffice(<ContractDetailScreen contractId={9501} />, { role: "OWNER" });
    const tracks = await screen.findByRole("list", { name: "계약 세 가지 상태" });
    expect(within(tracks).getByText("만기 지남")).not.toBeNull();
    expect(within(tracks).getByText("체결")).not.toBeNull();
  });

  it("만기가 지나고 잔금이 미정이면 지금 할 일 카드에 모아 바로 누를 버튼을 둔다", async () => {
    setMockContractState({
      contracts: [
        buildMockContract({
          contractId: 9503,
          leasePeriodStatus: "MATURITY_CONFIRMATION_NEEDED",
          leaseStartDate: "2020-01-01",
          leaseEndDate: "2021-12-31",
          balanceDueDate: "2020-01-01",
          settlementStatus: "UNDECIDED",
          openFollowupTaskCount: 1,
        }),
      ],
    });
    renderOffice(<ContractDetailScreen contractId={9503} />, { role: "OWNER" });
    const todo = within(
      (await screen.findByRole("heading", { name: "지금 할 일 3건" })).closest(
        "section",
      ) as HTMLElement,
    );
    expect(todo.getByText(/^2021-12-31에 끝났습니다\(\d+일 지남\)\. 재계약할지/)).not.toBeNull();
    expect(
      todo.getByText('잔금 예정일(2020-01-01)이 지났는데 상태가 아직 "미정"입니다.'),
    ).not.toBeNull();
    // 신규 접수 가능 여부를 읽은 뒤에 재계약 링크가 나타난다.
    expect(await todo.findByRole("link", { name: "재계약" })).not.toBeNull();
    expect(todo.getByRole("button", { name: "상태 변경" })).not.toBeNull();
    expect(todo.getByRole("button", { name: "잔금 상태 기록" })).not.toBeNull();
    expect(todo.getByRole("link", { name: "후속 업무 보기" })).not.toBeNull();
    const tracks = within(screen.getByRole("list", { name: "계약 세 가지 상태" }));
    expect(tracks.getByText(/^2021-12-31 종료 · \d+일 지남$/)).not.toBeNull();
    expect(tracks.getByText("예정일 2020-01-01 · 기록 없음")).not.toBeNull();
    // 계약 관리 카드의 관리 버튼은 할 일 카드와 별도로 늘 남는다.
    const management = within(screen.getByRole("region", { name: "계약 관리" }) as HTMLElement);
    expect(management.getByRole("button", { name: "계약 상태 변경" })).not.toBeNull();
    expect(management.getByRole("button", { name: "잔금 상태 기록" })).not.toBeNull();
  });

  it("초안은 상태 변경 버튼과 버전 이력이 없고 초안 수정 링크가 있다", async () => {
    setMockContractState({
      contracts: [
        buildMockContract({
          contractId: 9502,
          contractStatus: "DRAFT",
          leasePeriodStatus: null,
          settlementStatus: "UNDECIDED",
          currentRevisionId: null,
        }),
      ],
    });
    renderOffice(<ContractDetailScreen contractId={9502} />, { role: "OWNER" });
    expect(await screen.findByRole("link", { name: "초안 수정" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "계약 상태 변경" })).toBeNull();
    expect(screen.queryByText("버전 이력")).toBeNull();
    expect(screen.getByText(/초안에는 서류를 올릴 수 없습니다/)).not.toBeNull();
  });
});

describe("계약 상태 변경", () => {
  it("사유와 효력시각을 비우면 필드 오류를 보인다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    const dialog = await openStatusDialog(user);
    await user.click(within(dialog).getByRole("button", { name: "상태 변경" }));
    expect(await within(dialog).findByText("바꿀 상태를 선택해 주세요.")).not.toBeNull();
    expect(within(dialog).getByText("사유를 입력해 주세요.")).not.toBeNull();
    expect(within(dialog).getByText("실제 효력 날짜와 시간을 입력해 주세요.")).not.toBeNull();
  });

  it("종료로 바꾸면 계약 상태만 바뀌고 임대기간과 잔금 상태는 그대로다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    const dialog = await openStatusDialog(user);
    await user.selectOptions(within(dialog).getByLabelText(/바꿀 상태/), "ENDED");
    fillEffective(dialog);
    await user.type(within(dialog).getByLabelText("사유"), "만기 정상 종료");
    await user.click(within(dialog).getByRole("button", { name: "상태 변경" }));
    const tracks = await screen.findByRole("list", { name: "계약 세 가지 상태" });
    await waitFor(() => expect(within(tracks).getByText("종료")).not.toBeNull());
    expect(within(tracks).getByText("기간 중")).not.toBeNull();
    expect(within(tracks).getByText("예정")).not.toBeNull();
    expect(await screen.findByText(/체결 → 종료/)).not.toBeNull();
  });

  it("매매 계약에는 해제 선택지가 없다", async () => {
    setMockContractState({
      contracts: [
        buildMockContract({
          contractId: 9500,
          dealType: "SALE",
          leasePeriodStatus: null,
          salePrice: 1,
        }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9500} />, { role: "OWNER" });
    const dialog = await openStatusDialog(user);
    const options = Array.from(
      (within(dialog).getByLabelText(/바꿀 상태/) as HTMLSelectElement).options,
    ).map((option) => option.text);
    expect(options).not.toContain("해제");
    expect(options).toContain("무효 (오기록 정정)");
  });

  it("서버가 해제를 거절하면 안내 문구를 보여준다", async () => {
    server.use(
      http.patch("/api/contracts/9101/status", () =>
        errorResponse(409, "SALE_CANNOT_TERMINATE", "매매는 해제할 수 없습니다."),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    const dialog = await openStatusDialog(user);
    await user.selectOptions(within(dialog).getByLabelText(/바꿀 상태/), "TERMINATED");
    fillEffective(dialog);
    await user.type(within(dialog).getByLabelText("사유"), "합의 해제");
    await user.click(within(dialog).getByRole("button", { name: "상태 변경" }));
    expect(await within(dialog).findByText(/매매 계약은 해제로 바꿀 수 없습니다/)).not.toBeNull();
  });

  it("버전 충돌과 상태 전이 오류, 429를 구분해 안내한다", async () => {
    const user = userEvent.setup();
    server.use(http.patch("/api/contracts/9101/status", () => mockErrors.versionConflict(5)));
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    let dialog = await openStatusDialog(user);
    await user.selectOptions(within(dialog).getByLabelText(/바꿀 상태/), "CANCELLED");
    fillEffective(dialog);
    await user.type(within(dialog).getByLabelText("사유"), "취소");
    await user.click(within(dialog).getByRole("button", { name: "상태 변경" }));
    expect(await within(dialog).findByText(/다른 사용자가 먼저 수정했습니다/)).not.toBeNull();
    server.use(
      http.patch("/api/contracts/9101/status", () =>
        errorResponse(409, "INVALID_TRANSITION", "전이 불가"),
      ),
    );
    await user.click(within(dialog).getByRole("button", { name: "상태 변경" }));
    expect(await within(dialog).findByText(/지금 상태에서는 처리할 수 없습니다/)).not.toBeNull();
    server.use(http.patch("/api/contracts/9101/status", () => mockErrors.rateLimited(10)));
    dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "상태 변경" }));
    expect(await within(dialog).findByText(/요청이 너무 많습니다/)).not.toBeNull();
  });
});

describe("잔금 상태 기록", () => {
  it("잔금 상태만 바꾸고 계약 상태는 그대로 둔다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "잔금 상태 기록" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/계약 종료나 중개보수 수납 완료를 뜻하지 않습니다/),
    ).not.toBeNull();
    await user.selectOptions(within(dialog).getByLabelText(/바꿀 잔금 상태/), "COMPLETE");
    await user.click(within(dialog).getByRole("button", { name: "기록" }));
    const tracks = await screen.findByRole("list", { name: "계약 세 가지 상태" });
    await waitFor(() => expect(within(tracks).getByText("완료")).not.toBeNull());
    expect(within(tracks).getByText("체결")).not.toBeNull();
  });

  it("날짜와 시간 중 하나만 넣으면 함께 입력하라고 안내한다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "잔금 상태 기록" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/바꿀 잔금 상태/), "PARTIAL");
    fireEvent.change(within(dialog).getByLabelText(/실제 효력 날짜/), {
      target: { value: "2026-11-01" },
    });
    await user.click(within(dialog).getByRole("button", { name: "기록" }));
    expect(await within(dialog).findByText("날짜와 시간을 함께 입력해 주세요.")).not.toBeNull();
  });
});

describe("효력시각별 이력과 정정 버전", () => {
  it("체결 버전과 상태 변경 이력을 보여주고 자동 변경은 시스템 자동으로 표시한다", async () => {
    setMockContractState({
      contracts: [
        buildMockContract(
          { contractId: 9101 },
          {
            history: [
              {
                historyId: 1,
                track: "CONTRACT",
                fromStatus: null,
                toStatus: "SIGNED",
                reason: null,
                changedByMembershipId: 2,
                changedByMemberName: "이중개",
                effectiveAt: "2026-10-01T00:00:00+09:00",
                supersedesHistoryId: null,
                createdAt: "2026-10-01T10:00:00+09:00",
              },
              {
                historyId: 2,
                track: "LEASE_PERIOD",
                fromStatus: "BEFORE_START",
                toStatus: "IN_PROGRESS",
                reason: null,
                changedByMembershipId: null,
                changedByMemberName: null,
                effectiveAt: "2026-10-15T00:00:00+09:00",
                supersedesHistoryId: null,
                createdAt: "2026-10-15T00:01:00+09:00",
              },
              {
                historyId: 3,
                track: "CONTRACT",
                fromStatus: "ENDED",
                toStatus: "SIGNED",
                reason: "오입력 정정",
                changedByMembershipId: 2,
                changedByMemberName: "이중개",
                effectiveAt: "2026-10-02T00:00:00+09:00",
                supersedesHistoryId: 1,
                createdAt: "2026-10-20T10:00:00+09:00",
              },
            ],
          },
        ),
      ],
    });
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    expect(await screen.findByText("시작 전 → 기간 중")).not.toBeNull();
    expect(screen.getByText(/시스템 자동/)).not.toBeNull();
    expect(screen.getByText("이전 기록 정정")).not.toBeNull();
    expect(screen.queryByText("처음 → 체결")).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "이력 전체 보기" }));
    expect(screen.getByText("처음 → 체결")).not.toBeNull();
    await userEvent.setup().click(screen.getByRole("tab", { name: "버전" }));
    expect(await screen.findByText("버전 1")).not.toBeNull();
  });

  it("최신 두 건이 다른 페이지에 있어도 함께 표시하고 전체 보기는 원래 순서로 이동한다", async () => {
    const history = Array.from({ length: 51 }, (_, index) => ({
      historyId: index + 1,
      track: "CONTRACT",
      fromStatus: null,
      toStatus: "SIGNED",
      reason: `상태 기록 ${index + 1}`,
      effectiveAt: "2026-10-01T00:00:00+09:00",
      createdAt: "2026-10-01T10:00:00+09:00",
    }));
    setMockContractState({ contracts: [buildMockContract({ contractId: 9101 }, { history })] });
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });

    const section = within(await screen.findByRole("region", { name: "상태 변경 이력" }));
    expect(await section.findAllByRole("listitem")).toHaveLength(2);
    expect(
      section.getAllByRole("listitem").map((row) => row.textContent?.match(/상태 기록 \d+/)?.[0]),
    ).toEqual(["상태 기록 51", "상태 기록 50"]);
    await user.click(section.getByRole("button", { name: "이력 전체 보기" }));
    expect(section.getByText("사유: 상태 기록 1")).not.toBeNull();
    await user.click(section.getByRole("button", { name: "다음" }));
    expect(await section.findByText("사유: 상태 기록 26")).not.toBeNull();
    await user.click(section.getByRole("button", { name: "최근 이력만 보기" }));
    expect(section.getByText("사유: 상태 기록 51")).not.toBeNull();
  });

  it("핵심정보를 정정하면 새 버전이 추가되고 바뀐 항목만 이전과 현재로 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    const correction = await screen.findByRole("button", { name: "핵심정보 정정" });
    await waitFor(() => expect(correction.hasAttribute("disabled")).toBe(false));
    await user.click(correction);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("체결일"), { target: { value: "2026-10-03" } });
    fillEffective(dialog, "정정 효력");
    await user.type(within(dialog).getByLabelText("정정 사유"), "체결일 오기록");
    await user.click(within(dialog).getByRole("button", { name: "정정 버전 등록" }));
    await user.click(screen.getByRole("tab", { name: "버전" }));
    expect(await screen.findByText("버전 2")).not.toBeNull();
    expect(screen.getByText("정정 사유: 체결일 오기록")).not.toBeNull();
    expect(screen.getByText("체결일: 2026-10-01 → 2026-10-03")).not.toBeNull();
    const request = getMockContractState().contracts[0]?.revisions.at(-1);
    expect(request?.supersedesRevisionId).toBe(9101 * 10 + 1);
  });

  it("정정에는 사유와 효력시각이 필요하다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    const correction = await screen.findByRole("button", { name: "핵심정보 정정" });
    await waitFor(() => expect(correction.hasAttribute("disabled")).toBe(false));
    await user.click(correction);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "정정 버전 등록" }));
    expect(await within(dialog).findByText("사유를 입력해 주세요.")).not.toBeNull();
    expect(within(dialog).getByText("실제 효력 날짜와 시간을 입력해 주세요.")).not.toBeNull();
  });

  it("다른 사용자가 먼저 정정했으면 최신 값 확인 안내를 보여준다", async () => {
    server.use(
      http.post("/api/contracts/9101/corrections", () =>
        errorResponse(409, "CONTRACT_REVISION_CONFLICT", "최신 버전이 아닙니다."),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    const correction = await screen.findByRole("button", { name: "핵심정보 정정" });
    await waitFor(() => expect(correction.hasAttribute("disabled")).toBe(false));
    await user.click(correction);
    const dialog = await screen.findByRole("dialog");
    fillEffective(dialog, "정정 효력");
    await user.type(within(dialog).getByLabelText("정정 사유"), "정정");
    await user.click(within(dialog).getByRole("button", { name: "정정 버전 등록" }));
    expect(
      await within(dialog).findByText(/다른 사용자가 먼저 계약 핵심정보를 정정했습니다/),
    ).not.toBeNull();
  });

  it("당사자 번호 오류와 기간 겹침 오류를 안내한다", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/contracts/9101/corrections", () =>
        errorResponse(400, "INVALID_CONTRACT_PARTY", "당사자 오류"),
      ),
    );
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    const correction = await screen.findByRole("button", { name: "핵심정보 정정" });
    await waitFor(() => expect(correction.hasAttribute("disabled")).toBe(false));
    await user.click(correction);
    const dialog = await screen.findByRole("dialog");
    fillEffective(dialog, "정정 효력");
    await user.type(within(dialog).getByLabelText("정정 사유"), "정정");
    await user.click(within(dialog).getByRole("button", { name: "정정 버전 등록" }));
    expect(await within(dialog).findByText(/중복으로 보낸 당사자가 있습니다/)).not.toBeNull();
    server.use(
      http.post("/api/contracts/9101/corrections", () =>
        errorResponse(409, "PROPERTY_HAS_ACTIVE_CONTRACT", "겹침"),
      ),
    );
    await user.click(within(dialog).getByRole("button", { name: "정정 버전 등록" }));
    expect(
      await within(dialog).findByText(/기간이 겹치는 체결 계약이 이미 있습니다/),
    ).not.toBeNull();
  });

  it("정정 버전 번호가 첨부 서류의 계약 버전 표시와 맞는다", async () => {
    setMockContractState({
      contracts: [
        buildMockContract({
          contractId: 9101,
          documents: [
            {
              documentId: 1,
              documentType: "SALES_CONTRACT",
              versionNo: 1,
              contractRevisionId: 9101 * 10 + 1,
              retentionYears: 5,
              piiMaskingConfirmed: false,
            },
          ],
        }),
      ],
    });
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    const item = (await screen.findByText("거래계약서")).closest("li");
    await waitFor(() => expect(item?.textContent).toContain("계약 버전 1"));
    expect(item?.textContent).toContain("문서 버전 1");
  });

  it("체결 버전의 대체 버전 번호가 null이어도 버전 이력을 읽는다", async () => {
    const response = await listRevisions(9101);
    const signed = response.items.find((item) => item.revisionType === "SIGNED");
    expect(signed?.supersedesRevisionId).toBeNull();
  });

  it("버전 비교는 바뀐 항목만 이전과 현재로 만든다", () => {
    const base = buildMockContract({ contractId: 1 }).revisions[0];
    if (!base) throw new Error("revision");
    const changed = {
      ...base,
      previousSnapshot: base.currentSnapshot,
      currentSnapshot: {
        ...base.currentSnapshot,
        depositAmount: 400_000_000,
        signedDate: "2026-10-02",
      },
    };
    expect(describeRevisionChanges(changed)).toEqual([
      "체결일: 2026-10-01 → 2026-10-02",
      "보증금: 300,000,000원 → 400,000,000원",
    ]);
    expect(describeRevisionChanges(base)).toContain("체결일: 2026-10-01");
  });
});

/** 중복 대상 계약을 매물 주소로 찾아 9101번을 고른다. */
async function pickDuplicateTarget(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  await user.type(within(dialog).getByRole("combobox", { name: /중복 대상 계약/ }), "정릉로");
  const listbox = await within(dialog).findByRole("listbox", { name: "계약 후보" });
  const options = within(listbox).getAllByRole("option");
  // 지금 보고 있는 계약(9102)은 후보에서 빠진다.
  expect(options.map((option) => option.textContent)).toEqual([expect.stringContaining("#9101")]);
  await user.click(options[0] as HTMLElement);
}

describe("중복 제외와 접근 제한", () => {
  it("중복 제외 창은 열 때 계약 목록을 받아 오지 않고 주소 검색 결과가 한도를 넘어도 찾을 수 있다", async () => {
    const contracts = Array.from({ length: 130 }, (_, index) =>
      buildMockContract({ contractId: 9200 + index }),
    );
    const others = Array.from({ length: 3 }, (_, index) =>
      buildMockContract(
        { contractId: 9400 + index },
        { propertyAddress: "서울특별시 성북구 동소문로 5" },
      ),
    );
    setMockContractState({
      contracts: [...contracts, ...others, buildMockContract({ contractId: 9102 })],
    });
    let calls = 0;
    const bodies: unknown[] = [];
    server.use(
      http.post("/api/contracts/search", async ({ request }) => {
        calls += 1;
        bodies.push(await request.clone().json());
        expect(new URL(request.url).search).toBe("");
        return undefined;
      }),
      http.get("/api/contracts", () => {
        calls += 1;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9102} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "중복 계약으로 제외" }));
    const dialog = await screen.findByRole("dialog");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(calls).toBe(0);
    await user.type(within(dialog).getByRole("combobox", { name: /중복 대상 계약/ }), "정릉로");
    const listbox = await within(dialog).findByRole("listbox", { name: "계약 후보" });
    const options = within(listbox).getAllByRole("option");
    expect(options).toHaveLength(CONTRACT_SEARCH_SIZE);
    // 서버가 받는 크기(25, 50, 100)를 지킨다.
    expect([25, 50, 100]).toContain(CONTRACT_SEARCH_SIZE);
    expect(within(dialog).getByText(/후보가 더 있습니다/)).not.toBeNull();
    // 서버는 주소와 상세 주소(동·호수)를 따로 맞춰 보므로 한쪽만 입력해 좁히라고 안내한다.
    expect(within(dialog).getByText(/동·호수 중 한쪽만 입력해 좁혀 보세요/)).not.toBeNull();
    // 안내대로 주소의 다른 부분을 입력하면 후보가 좁혀진다.
    const field = within(dialog).getByRole("combobox", { name: /중복 대상 계약/ });
    await user.clear(field);
    await user.type(field, "동소문로 5");
    const narrowed = await within(dialog).findByRole("listbox", { name: "계약 후보" });
    expect(within(narrowed).getAllByRole("option")).toHaveLength(3);
    expect(within(dialog).queryByText(/후보가 더 있습니다/)).toBeNull();
    expect(bodies).toEqual([
      { criteria: { propertyAddress: "정릉로" }, page: 0, size: CONTRACT_SEARCH_SIZE },
      { criteria: { propertyAddress: "동소문로 5" }, page: 0, size: CONTRACT_SEARCH_SIZE },
    ]);
  });

  it("같은 주소의 계약이 25건을 넘어도 뒤쪽 계약까지 모두 후보로 보이고 고를 수 있다", async () => {
    const contracts = Array.from({ length: 60 }, (_, index) =>
      buildMockContract({ contractId: 9200 + index }),
    );
    setMockContractState({ contracts: [...contracts, buildMockContract({ contractId: 9102 })] });
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9102} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "중복 계약으로 제외" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByRole("combobox", { name: /중복 대상 계약/ }),
      "서울특별시 성북구 정릉로 77",
    );
    const listbox = await within(dialog).findByRole("listbox", { name: "계약 후보" });
    const options = within(listbox).getAllByRole("option");
    expect(options).toHaveLength(60);
    expect(within(dialog).queryByText(/후보가 더 있습니다/)).toBeNull();
    const lastId = /#(\d+)/.exec(options[59]?.textContent ?? "")?.[1];
    expect(lastId).toBeDefined();
    await user.click(options[59] as HTMLElement);
    expect(within(dialog).getByText("선택한 계약").parentElement?.textContent).toContain(
      `#${lastId}`,
    );
  });

  it("검색 결과에 없는 계약이면 찾을 수 없다고 안내하고 오류와 구분한다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "중복 계약으로 제외" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("combobox", { name: /중복 대상 계약/ }), "없는주소");
    expect(await within(dialog).findByText(/일치하는 계약 후보가 없습니다/)).not.toBeNull();
    expect(within(dialog).getByText(/매물명이나 연락처로는 찾을 수 없습니다/)).not.toBeNull();
  });

  it("대표만 중복 제외 버튼을 보고 제외하면 제외 정보가 표시된다", async () => {
    setMockContractState({
      contracts: [buildMockContract({ contractId: 9101 }), buildMockContract({ contractId: 9102 })],
    });
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9102} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "중복 계약으로 제외" }));
    const dialog = await screen.findByRole("dialog");
    await pickDuplicateTarget(user, dialog);
    await user.type(within(dialog).getByLabelText("사유"), "같은 계약을 두 번 입력");
    await user.click(within(dialog).getByRole("button", { name: "중복 제외" }));
    expect(await screen.findByText(/중복 제외된 계약입니다/)).not.toBeNull();
    expect(screen.getByText(/같은 계약을 두 번 입력/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "계약 9101" })).not.toBeNull();
  });

  it("중복 제외 사유와 대상이 없으면 오류를 보이고 소속공인중개사에게는 버튼이 없다", async () => {
    const user = userEvent.setup();
    const first = renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "중복 계약으로 제외" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "중복 제외" }));
    expect(await within(dialog).findByText("중복 대상 계약을 선택해 주세요.")).not.toBeNull();
    expect(within(dialog).getByText("사유를 입력해 주세요.")).not.toBeNull();
    first.unmount();
    cleanup();
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "AGENT" });
    await screen.findByRole("button", { name: "핵심정보 정정" });
    expect(screen.queryByRole("button", { name: "중복 계약으로 제외" })).toBeNull();
  });

  it("서버가 이미 제외된 계약이라고 하면 안내한다", async () => {
    setMockContractState({
      contracts: [buildMockContract({ contractId: 9101 }), buildMockContract({ contractId: 9102 })],
    });
    server.use(
      http.post("/api/contracts/9102/duplicate-exclusion", () =>
        errorResponse(409, "CONTRACT_ACTION_NOT_ALLOWED", "불가"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9102} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "중복 계약으로 제외" }));
    const dialog = await screen.findByRole("dialog");
    await pickDuplicateTarget(user, dialog);
    await user.type(within(dialog).getByLabelText("사유"), "중복");
    await user.click(within(dialog).getByRole("button", { name: "중복 제외" }));
    expect(
      await within(dialog).findByText(/지금 계약 상태에서는 할 수 없는 작업입니다/),
    ).not.toBeNull();
  });

  it("중개보조원은 요청 없이 접근 권한 화면을 본다", async () => {
    let called = false;
    server.use(
      http.get("/api/contracts/9101", () => {
        called = true;
        return mockErrors.forbidden();
      }),
    );
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "DEPUTY" });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
    expect(called).toBe(false);
  });

  it("서버가 403을 돌려주면 접근 권한 화면을 보여준다", async () => {
    server.use(http.get("/api/contracts/9101", () => mockErrors.forbidden()));
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "AGENT" });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
  });

  it("없는 계약, 서버 오류, 429를 구분해 보여준다", async () => {
    const first = renderOffice(<ContractDetailScreen contractId={1} />, { role: "OWNER" });
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).not.toBeNull();
    first.unmount();
    server.use(http.get("/api/contracts/9101", () => mockErrors.server()));
    const second = renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    expect(await screen.findByText("문제가 발생했습니다")).not.toBeNull();
    second.unmount();
    server.use(http.get("/api/contracts/9101", () => mockErrors.rateLimited(30)));
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
    expect(await screen.findByText("요청이 너무 많습니다")).not.toBeNull();
  });

  it("읽기 전용 상태에서는 변경 버튼이 비활성이다", async () => {
    renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER", isReadOnly: true });
    const button = await screen.findByRole("button", { name: "핵심정보 정정" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "계약 상태 변경" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe("검토 보완: 읽기 전용·상태 문구 일관성·탭 줄", () => {
  async function waitIntake() {
    await waitFor(() =>
      expect(screen.queryByText("자료 입력 가능 범위를 확인하고 있습니다.")).toBeNull(),
    );
  }

  it("읽기 전용이면 머리말과 할 일 카드 어디에도 재계약 링크가 없다", async () => {
    setMockContractState({
      contracts: [
        buildMockContract({
          contractId: 9504,
          leasePeriodStatus: "MATURITY_CONFIRMATION_NEEDED",
          leaseStartDate: "2020-01-01",
          leaseEndDate: "2021-12-31",
        }),
      ],
    });
    renderOffice(<ContractDetailScreen contractId={9504} />, { role: "OWNER", isReadOnly: true });
    await screen.findByRole("heading", { name: "지금 할 일 1건" });
    await waitIntake();
    expect(screen.getByRole("link", { name: "매물 보기" })).not.toBeNull();
    expect(screen.queryByRole("link", { name: "재계약" })).toBeNull();
  });

  it("읽기 전용이 아니면 같은 계약에서 머리말과 할 일 카드에 재계약이 보인다", async () => {
    setMockContractState({
      contracts: [
        buildMockContract({
          contractId: 9504,
          leasePeriodStatus: "MATURITY_CONFIRMATION_NEEDED",
          leaseStartDate: "2020-01-01",
          leaseEndDate: "2021-12-31",
        }),
      ],
    });
    renderOffice(<ContractDetailScreen contractId={9504} />, { role: "OWNER" });
    await waitFor(() => expect(screen.getAllByRole("link", { name: "재계약" })).toHaveLength(2));
  });

  it("서버는 만기 지남인데 브라우저 날짜로는 아직 남았으면 남은 일수를 쓰지 않는다", async () => {
    setMockContractState({
      contracts: [
        buildMockContract({
          contractId: 9505,
          leasePeriodStatus: "MATURITY_CONFIRMATION_NEEDED",
          leaseStartDate: "2098-01-01",
          leaseEndDate: "2099-01-01",
        }),
      ],
    });
    renderOffice(<ContractDetailScreen contractId={9505} />, { role: "OWNER" });
    await screen.findByRole("heading", { name: "임대 만기가 지났습니다" });
    expect(
      screen.getByText("2099-01-01에 끝났습니다. 재계약할지, 계약을 끝낼지 확인해 주세요."),
    ).not.toBeNull();
    const tracks = within(screen.getByRole("list", { name: "계약 세 가지 상태" }));
    expect(tracks.getByText("2099-01-01 종료")).not.toBeNull();
    expect(screen.queryByText(/일 남음/)).toBeNull();
  });

  it("서버는 기간 중인데 브라우저 날짜로는 이미 지났으면 지난 일수를 쓰지 않는다", async () => {
    setMockContractState({
      contracts: [
        buildMockContract({
          contractId: 9506,
          leasePeriodStatus: "IN_PROGRESS",
          leaseStartDate: "2020-01-01",
          leaseEndDate: "2021-12-31",
        }),
      ],
    });
    renderOffice(<ContractDetailScreen contractId={9506} />, { role: "OWNER" });
    const tracks = within(await screen.findByRole("list", { name: "계약 세 가지 상태" }));
    expect(tracks.getByText("기간 중")).not.toBeNull();
    expect(tracks.getByText("2021-12-31 종료")).not.toBeNull();
    expect(screen.queryByText(/일 지남/)).toBeNull();
  });

  it("종료된 계약도 오기록 정정(무효)을 위해 계약 상태 변경을 그대로 열 수 있다(기존 규칙 유지)", async () => {
    setMockContractState({
      contracts: [buildMockContract({ contractId: 9507, contractStatus: "ENDED" })],
    });
    const user = userEvent.setup();
    renderOffice(<ContractDetailScreen contractId={9507} />, { role: "OWNER" });
    const button = await screen.findByRole("button", { name: "계약 상태 변경" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    await user.click(button);
    const dialog = await screen.findByRole("dialog");
    const options = Array.from(
      (within(dialog).getByLabelText(/바꿀 상태/) as HTMLSelectElement).options,
    ).map((option) => option.text);
    expect(options).toContain("무효 (오기록 정정)");
    expect(options).not.toContain("종료");
  });

  it("탭 줄이 넘치면 오른쪽 끝을 흐리게 해 가로로 밀 수 있음을 알린다", async () => {
    const scrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth");
    const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
      configurable: true,
      get() {
        return (this as HTMLElement).getAttribute("aria-label") === "계약 하위 메뉴" ? 410 : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get() {
        return (this as HTMLElement).getAttribute("aria-label") === "계약 하위 메뉴" ? 350 : 0;
      },
    });
    try {
      renderOffice(<ContractDetailScreen contractId={9101} />, { role: "OWNER" });
      await screen.findByRole("navigation", { name: "계약 하위 메뉴" });
      expect(screen.getByTestId("contract-sub-nav-more")).not.toBeNull();
    } finally {
      if (scrollWidth) Object.defineProperty(HTMLElement.prototype, "scrollWidth", scrollWidth);
      if (clientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", clientWidth);
    }
  });
});
