// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import {
  getMockViewPreference,
  resetMockViewPreferences,
  saveMockViewPreference,
  setMockViewPreferenceRestricted,
} from "@/mocks/handlers/view-preferences";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import {
  confirmSessionPrincipalInTab,
  forgetConfirmedSessionPrincipalInTab,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import { renderOffice } from "@/shared/testing/office-render";
import { ArrangedTable } from "./arranged-table";

const KEY = "customers.table";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  setMockWorkFeatures({ viewPreferences: true });
  confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockWorkFeatures();
  resetMockViewPreferences();
  resetConfirmedSessionPrincipalsForTest();
  window.localStorage.clear();
});

afterAll(() => stopServer());

function open() {
  return renderOffice(
    <ArrangedTable
      viewKey={KEY}
      fixedKeys={["name"]}
      caption="고객 목록"
      columns={[
        { key: "name", header: "이름", render: (row: { id: number }) => `고객 ${row.id}` },
        { key: "type", header: "구분", render: () => "개인" },
        { key: "phone", header: "연락처", render: () => "없음" },
      ]}
      rows={[{ id: 1 }]}
      getRowId={(row) => String(row.id)}
      page={1}
      pageSize={25}
      onPageChange={() => undefined}
      onPageSizeChange={() => undefined}
    />,
    { role: "AGENT" },
  );
}

function headers(): Array<string | null> {
  return screen.getAllByRole("columnheader").map((cell) => cell.textContent);
}

async function openSettings(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "열 설정" }));
  return screen.getByRole("dialog", { name: "고객 목록 열 설정" });
}

describe("구성원이 정하는 표의 열", () => {
  it("기능이 없는 서버에서는 설정을 묻지 않고 지금 표 그대로 보인다", async () => {
    setMockWorkFeatures(null);
    let asked = 0;
    server.use(
      http.get("/api/view-preferences/:key", () => {
        asked += 1;
        return mockErrors.notFound();
      }),
    );
    const { queryClient } = open();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(headers()).toEqual(["이름", "구분", "연락처"]);
    expect(screen.queryByRole("button", { name: "열 설정" })).toBeNull();
    expect(asked).toBe(0);
  });

  it("열을 숨기고 옮겨 저장하고 처음 상태로 되돌린다", async () => {
    const user = userEvent.setup();
    open();
    let dialog = await openSettings(user);
    expect(within(dialog).queryByRole("checkbox", { name: "이름" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "연락처 위로" }));
    expect(within(dialog).getByText("연락처 순서를 1번째로 옮겼습니다.")).not.toBeNull();
    await user.click(within(dialog).getByRole("checkbox", { name: "구분" }));
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByText(/다른 기기에서도 같은 모양/)).not.toBeNull();
    expect(headers()).toEqual(["이름", "연락처"]);
    expect(getMockViewPreference(KEY)?.value).toEqual({
      hidden: ["type"],
      order: ["phone", "type"],
    });

    dialog = await openSettings(user);
    await user.click(within(dialog).getByRole("button", { name: "처음 상태로 되돌리기" }));
    await waitFor(() => expect(headers()).toEqual(["이름", "구분", "연락처"]));
    expect(getMockViewPreference(KEY)).toMatchObject({ value: null, version: 2 });
  });

  it("저장된 설정을 읽지 못하면 원래 표를 보이고 다시 읽을 때까지 설정을 바꾸지 못하게 한다", async () => {
    saveMockViewPreference(KEY, { hidden: ["type"], order: [] });
    let failures = 0;
    server.use(
      http.get("/api/view-preferences/:key", () => {
        failures += 1;
        return mockErrors.server();
      }),
    );
    const { queryClient } = open();
    await waitFor(() => expect(failures).toBe(1));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(headers()).toEqual(["이름", "구분", "연락처"]);
    expect(screen.queryByRole("button", { name: "열 설정" })).toBeNull();
    server.resetHandlers();
    await queryClient.invalidateQueries({ queryKey: ["office", "view-preference"] });
    expect(await screen.findByRole("button", { name: "열 설정" })).not.toBeNull();
    expect(headers()).toEqual(["이름", "연락처"]);
  });

  it("다른 기기가 먼저 저장했으면 그 값을 지키고 이번에 바꾼 것만 더한다", async () => {
    const user = userEvent.setup();
    open();
    const dialog = await openSettings(user);
    saveMockViewPreference(KEY, { hidden: ["phone"], order: [], note: 1 });
    await user.click(within(dialog).getByRole("checkbox", { name: "구분" }));
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(headers()).toEqual(["이름"]));
    expect(getMockViewPreference(KEY)).toMatchObject({
      value: { hidden: ["phone", "type"], order: [], note: 1 },
      version: 2,
    });
  });

  it("다른 기기가 먼저 바꾼 설정은 지우지 않고 보여 준 뒤 다시 고르게 한다", async () => {
    saveMockViewPreference(KEY, { hidden: ["type"], order: [] });
    const user = userEvent.setup();
    open();
    let dialog = await openSettings(user);
    saveMockViewPreference(KEY, { hidden: ["phone"], order: [] });
    await user.click(within(dialog).getByRole("button", { name: "처음 상태로 되돌리기" }));
    expect(await screen.findByText(/다른 기기에서 먼저 바꾼 설정을 불러왔습니다/)).not.toBeNull();
    expect(headers()).toEqual(["이름", "구분"]);
    expect(getMockViewPreference(KEY)?.value).toEqual({ hidden: ["phone"], order: [] });

    dialog = await openSettings(user);
    await user.click(within(dialog).getByRole("button", { name: "처음 상태로 되돌리기" }));
    await waitFor(() => expect(headers()).toEqual(["이름", "구분", "연락처"]));
  });

  it("창을 연 사이 다른 기기의 설정이 먼저 반영돼도 본 적 없는 설정은 지우지 않는다", async () => {
    saveMockViewPreference(KEY, { hidden: ["type"], order: [] });
    const user = userEvent.setup();
    const { queryClient } = open();
    const dialog = await openSettings(user);
    saveMockViewPreference(KEY, { hidden: ["phone"], order: [] });
    await queryClient.refetchQueries({ queryKey: ["office", "view-preference"] });
    await user.click(within(dialog).getByRole("button", { name: "처음 상태로 되돌리기" }));
    expect(await screen.findByText(/다른 기기에서 먼저 바꾼 설정을 불러왔습니다/)).not.toBeNull();
    expect(getMockViewPreference(KEY)?.value).toEqual({ hidden: ["phone"], order: [] });
    expect(headers()).toEqual(["이름", "구분"]);
  });

  it("저장을 기다리는 사이 계정이 바뀌면 새 계정에 이어서 저장하지 않는다", async () => {
    const user = userEvent.setup();
    open();
    const dialog = await openSettings(user);
    let sent = 0;
    server.use(
      http.put("/api/view-preferences/:key", () => {
        sent += 1;
        forgetConfirmedSessionPrincipalInTab("member");
        confirmSessionPrincipalInTab("member", { userId: 8, officeId: 12 });
        return mockErrors.versionConflict(1);
      }),
    );
    await user.click(within(dialog).getByRole("checkbox", { name: "구분" }));
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await within(dialog).findByText(/설정을 저장하지 못했습니다/)).not.toBeNull();
    expect(sent).toBe(1);
    expect(getMockViewPreference(KEY)).toBeUndefined();
    expect(window.localStorage.length).toBe(0);
  });

  it("읽기 전용 사무소에서는 이 기기에만 두고 다른 기기가 새로 저장하면 그 값을 따른다", async () => {
    setMockViewPreferenceRestricted(true);
    const user = userEvent.setup();
    open();
    const dialog = await openSettings(user);
    await user.click(within(dialog).getByRole("checkbox", { name: "구분" }));
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByText(/이 기기에만 적용했습니다/)).not.toBeNull();
    expect(headers()).toEqual(["이름", "연락처"]);
    expect(getMockViewPreference(KEY)).toBeUndefined();

    cleanup();
    open();
    await waitFor(() => expect(headers()).toEqual(["이름", "연락처"]));

    cleanup();
    saveMockViewPreference(KEY, { hidden: ["phone"], order: [] });
    open();
    await waitFor(() => expect(headers()).toEqual(["이름", "구분"]));
  });

  it("저장하지 못하면 고른 내용을 남기고 알린다", async () => {
    server.use(http.put("/api/view-preferences/:key", () => mockErrors.server()));
    const user = userEvent.setup();
    open();
    const dialog = await openSettings(user);
    await user.click(within(dialog).getByRole("checkbox", { name: "구분" }));
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await within(dialog).findByText(/설정을 저장하지 못했습니다/)).not.toBeNull();
    expect(within(dialog).getByRole<HTMLInputElement>("checkbox", { name: "구분" }).checked).toBe(
      false,
    );
    expect(headers()).toEqual(["이름", "구분", "연락처"]);
  });
});
