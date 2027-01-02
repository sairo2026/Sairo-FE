// @vitest-environment jsdom
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { LaunchAvailabilitySchema } from "@/shared/api/launch-availability";
import { readShares, replaceShares, sameIds } from "./work-shares";

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => server.resetHandlers());
afterAll(() => stop());

const target = { targetType: "PROPERTY", targetId: 12 } as const;
const old = [{ membershipId: 5, name: "시험 직원" }];
const next = [{ membershipId: 8, name: "시험 직원 2" }];

it("개방 표식이 없는 구 서버와 문자열 응답은 편집을 열지 않는다", () => {
  const common = {
    memberSignup: true,
    officeAdmission: true,
    customerIntake: true,
    customerEmailVerification: true,
  };
  for (const value of [undefined, false, "true", true]) {
    const result = LaunchAvailabilitySchema.parse({ ...common, workSharingAvailable: value });
    expect(result.workSharingAvailable === true).toBe(value === true);
  }
});
it("순서를 무시하고 현재 인원 전체가 같은지 확인한다", () => {
  expect(sameIds([5, 8], [8, 5])).toBe(true);
  expect(sameIds([5, 8], [8])).toBe(false);
  expect(sameIds([5, 5], [5, 8])).toBe(false);
});
it("조회한 공동 담당 전체를 변경 전 조건으로 보내고 변경 결과를 확인한다", async () => {
  let body: unknown;
  let query = "";
  server.use(
    http.get("/api/work/lookup", ({ request }) => {
      query = new URL(request.url).search;
      return HttpResponse.json({ items: [{ ...target, sharedMembers: old }] });
    }),
    http.put("/api/work/shares/PROPERTY/12", async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({ ...target, members: next });
    }),
  );
  const previous = await readShares(target);
  expect(new URLSearchParams(query).get("ids")).toBe("12");
  expect(new URLSearchParams(query).get("targetType")).toBe("PROPERTY");
  expect(await replaceShares(target, previous, [8])).toEqual(next);
  expect(body).toEqual({ expectedMembershipIds: [5], membershipIds: [8] });
});
it("조회 대상이 다르면 빈 집합으로 간주하지 않는다", async () => {
  server.use(
    http.get("/api/work/lookup", () =>
      HttpResponse.json({ items: [{ ...target, targetId: 13, sharedMembers: [] }] }),
    ),
  );
  await expect(readShares(target)).rejects.toThrow();
});
it.each([409, 503])("저장 실패 %i 시 자동 재전송하지 않는다", async (status) => {
  let count = 0;
  server.use(
    http.put("/api/work/shares/PROPERTY/12", () => {
      count++;
      return HttpResponse.json(
        { code: status === 409 ? "VERSION_CONFLICT" : "INTERNAL_ERROR", message: "test" },
        { status },
      );
    }),
  );
  await expect(replaceShares(target, old, [])).rejects.toThrow();
  expect(count).toBe(1);
});
it("수정 허용을 주면 함께 보내고, 서버가 저장한 수정 허용이 다르면 확정으로 처리하지 않는다", async () => {
  const bodies: unknown[] = [];
  let saved = [8];
  server.use(
    http.put("/api/work/shares/PROPERTY/12", async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json({
        ...target,
        members: next.map((item) => ({ ...item, canEdit: saved.includes(item.membershipId) })),
        editableMembershipIds: saved,
      });
    }),
  );
  await expect(replaceShares(target, old, [8], [8])).resolves.toHaveLength(1);
  expect(bodies).toEqual([
    { expectedMembershipIds: [5], membershipIds: [8], editableMembershipIds: [8] },
  ]);
  saved = [];
  await expect(replaceShares(target, old, [8], [8])).rejects.toThrow();
});
it("저장 응답과 요청한 인원이 다르면 확정으로 처리하지 않는다", async () => {
  server.use(
    http.put("/api/work/shares/PROPERTY/12", () => HttpResponse.json({ ...target, members: old })),
  );
  await expect(replaceShares(target, [], [8])).rejects.toThrow();
});
