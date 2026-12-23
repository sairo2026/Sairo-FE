// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { getMockOfficeState, resetMockOfficeState, setMockOfficeState } from "./office";
import { server, startMockServer } from "../server";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  server.resetHandlers();
  resetMockOfficeState();
});

afterAll(() => stopServer());

async function patchRole(body: Record<string, unknown>) {
  const version = getMockOfficeState().detail.version;
  return fetch("http://localhost/api/memberships/2/role", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "If-Match": String(version) },
    body: JSON.stringify(body),
  });
}

async function readDetail() {
  const response = await fetch("http://localhost/api/memberships/2");
  return (await response.json()) as { role: string; qualificationNumber: string | null };
}

describe("모의 API: 자격 구분 변경", () => {
  it("승격에 성공하면 입력한 자격번호가 구성원 상세에 남고 인원 집계가 바뀐다", async () => {
    setMockOfficeState({
      detail: { ...getMockOfficeState().detail, role: "DEPUTY", qualificationNumber: null },
    });
    const before = { ...getMockOfficeState().quota };
    const response = await patchRole({
      role: "AGENT",
      qualificationNumber: " 서울-2024.1 ",
      ownerConfirmed: true,
    });
    expect(response.status).toBe(200);
    const detail = await readDetail();
    expect(detail.role).toBe("AGENT");
    expect(detail.qualificationNumber).toBe("서울-2024.1");
    const after = getMockOfficeState().quota;
    expect(after.qualifiedCount).toBe(before.qualifiedCount + 1);
    expect(after.deputyCount).toBe(before.deputyCount - 1);
    // 자격번호 있는 직원이 늘면 한도(5배)도 함께 늘어난다.
    expect(after.deputyLimit).toBe(after.qualifiedCount * 5);
    expect(after.exceeded).toBe(false);
  });

  it("승격 검증에 실패하면 상세와 집계는 그대로다", async () => {
    setMockOfficeState({
      detail: { ...getMockOfficeState().detail, role: "DEPUTY", qualificationNumber: null },
    });
    const before = { ...getMockOfficeState().quota };
    const response = await patchRole({
      role: "AGENT",
      qualificationNumber: "",
      ownerConfirmed: false,
    });
    expect(response.status).toBe(400);
    const detail = await readDetail();
    expect(detail.role).toBe("DEPUTY");
    expect(detail.qualificationNumber).toBeNull();
    expect(getMockOfficeState().quota).toEqual(before);
  });

  it("강등하면 자격번호를 비우고 집계를 옮긴다", async () => {
    const before = { ...getMockOfficeState().quota };
    const response = await patchRole({ role: "DEPUTY" });
    expect(response.status).toBe(200);
    const detail = await readDetail();
    expect(detail.role).toBe("DEPUTY");
    expect(detail.qualificationNumber).toBeNull();
    const after = getMockOfficeState().quota;
    expect(after.qualifiedCount).toBe(before.qualifiedCount - 1);
    expect(after.deputyCount).toBe(before.deputyCount + 1);
    // 자격번호 있는 직원이 줄면 한도(5배)도 함께 줄어든다.
    expect(after.deputyLimit).toBe(after.qualifiedCount * 5);
    expect(after.exceeded).toBe(false);
  });

  it("강등 후의 새 한도와 정확히 같으면 허용하고 한도 안으로 집계한다", async () => {
    setMockOfficeState({
      quota: { qualifiedCount: 2, deputyCount: 4, deputyLimit: 10, exceeded: false },
    });
    const response = await patchRole({ role: "DEPUTY" });
    expect(response.status).toBe(200);
    expect(getMockOfficeState().quota).toEqual({
      qualifiedCount: 1,
      deputyCount: 5,
      deputyLimit: 5,
      exceeded: false,
    });
  });

  it("강등 후의 새 한도(자격번호 있는 직원 수의 5배)를 넘으면 DEPUTY_QUOTA_EXCEEDED로 거절한다", async () => {
    // 현재 한도(10) 안이지만, 강등하면 한도가 5로 줄어 자격번호 없는 직원 6명이 넘는다.
    setMockOfficeState({
      quota: { qualifiedCount: 2, deputyCount: 5, deputyLimit: 10, exceeded: false },
    });
    const response = await patchRole({ role: "DEPUTY" });
    expect(response.status).toBe(409);
    const body = (await response.json()) as { code: string };
    expect(body.code).toBe("DEPUTY_QUOTA_EXCEEDED");
    const detail = await readDetail();
    expect(detail.role).toBe("AGENT");
  });
});
