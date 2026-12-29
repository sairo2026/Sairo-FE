import { randomUUID } from "node:crypto";
import { pageApi } from "./support/flows";
import { createProperty } from "./support/followup";
import { ensureWorld, loginAs } from "./support/journey-world";
import { expect, test } from "./support/test";

// 화면 조작이 멈추면 어느 단계인지 바로 드러나게 한다.
test.use({ actionTimeout: 20_000 });

type Detail = {
  propertyId: number;
  registrationStage: string;
  managingMembershipId: number | null;
  version: number;
};

test("임시저장 매물 여러 건을 한 번에 활성 등록하고 처리하지 못한 매물을 알린다", async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const world = await ensureWorld(browser, request);
  // 중개보조원은 담당자로 지정할 수 없으므로 공인중개사를 다른 담당자로 쓴다.
  if (!world.agent) throw new Error("공인중개사 구성원이 준비되지 않았습니다.");
  const agent = world.agent;
  const step = (name: string) => console.log(`SAIRO-EVIDENCE BULK-ACTIVATE ${name}`);
  const { page, context } = await loginAs(browser, world.a.owner.email);
  const tag = `합성 일괄 ${randomUUID().slice(0, 8)}`;
  const read = async (id: number) => {
    const result = await pageApi<Detail>(page, "GET", `/api/properties/${id}`);
    expect(result.status).toBe(200);
    return result.body;
  };
  try {
    // 이미 활성인 매물에서 카테고리와 다른 구성원의 번호를 읽는다. 이 매물은 끝까지 바뀌지 않아야 한다.
    const activePath = await createProperty(page, `${tag} 활성`, agent.name);
    const active = await read(Number(activePath.split("/").at(-1)));
    const categoryId = (active as Detail & { categoryId: number }).categoryId;
    const create = async (name: string, body: Record<string, unknown>) => {
      const result = await pageApi<Detail>(
        page,
        "POST",
        "/api/properties",
        { name: `${tag} ${name}`, categoryId, ...body },
        { "Idempotency-Key": randomUUID() },
      );
      expect(result.status, JSON.stringify(result.body)).toBe(201);
      expect(result.body.registrationStage).toBe("DRAFT");
      return result.body.propertyId;
    };
    const address = (no: number) => `서울특별시 종로구 일괄로 ${no}`;
    const base = Math.floor(Math.random() * 90_000) + 1_000;
    const unassigned = await create("담당자 없음", { address: address(base) });
    const assigned = await create("담당자 있음", {
      address: address(base + 1),
      managingMembershipId: active.managingMembershipId,
    });
    const changed = await create("먼저 수정됨", { address: address(base + 2) });
    const noAddress = await create("주소 없음", {});
    step("준비 완료");

    await page.goto("/properties");
    const search = page.getByRole("searchbox", { name: "매물 검색" });
    await search.fill(tag);
    await search.press("Enter");
    await expect(page.getByRole("link", { name: `${tag} 주소 없음` })).toBeVisible();
    await expect(page.getByRole("link", { name: `${tag} 활성`, exact: true })).toBeVisible();
    await page.getByLabel("전체 선택").first().check();
    await page.getByRole("button", { name: /활성 등록/ }).click();
    const confirm = page.getByRole("dialog", {
      name: "임시저장 매물 4건을 활성 등록하시겠습니까?",
    });
    await expect(confirm.getByRole("list", { name: "주소가 없는 매물" })).toContainText(
      `${tag} 주소 없음`,
    );
    await confirm
      .getByLabel(/담당자 지정이 필요한 2건의 담당자/)
      .selectOption({ label: world.a.owner.name });

    step("대상과 담당자 선택");

    // 창을 연 뒤 다른 곳에서 먼저 수정한 매물은 덮어쓰지 않고 실패로 알려야 한다.
    const before = await read(changed);
    const edited = await pageApi(
      page,
      "PATCH",
      `/api/properties/${changed}`,
      { memo: "먼저 수정" },
      { "If-Match": String(before.version) },
    );
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);

    await confirm.getByRole("button", { name: "활성 등록" }).click();
    const result = page.getByRole("dialog", { name: "매물 2건을 활성 등록했습니다." });
    await expect(result).toBeVisible({ timeout: 30_000 });
    const failed = result.getByRole("list", { name: "처리하지 못한 매물" });
    await expect(failed.getByRole("listitem")).toHaveCount(2);
    await expect(failed).toContainText(`${tag} 먼저 수정됨`);
    await expect(failed).toContainText(`${tag} 주소 없음`);
    await expect(result.getByRole("list", { name: "결과를 확인하지 못한 매물" })).toHaveCount(0);
    await result.getByRole("button", { name: "확인" }).click();

    step("결과 안내 확인");
    const saved = await read(unassigned);
    expect(saved.registrationStage).toBe("ACTIVE");
    expect(saved.managingMembershipId).not.toBeNull();
    expect(saved.managingMembershipId).not.toBe(active.managingMembershipId);
    expect(await read(assigned)).toMatchObject({
      registrationStage: "ACTIVE",
      managingMembershipId: active.managingMembershipId,
    });
    expect((await read(changed)).registrationStage).toBe("DRAFT");
    expect((await read(noAddress)).registrationStage).toBe("DRAFT");
    expect((await read(active.propertyId)).version).toBe(active.version);
    step("저장 확인 activated=2 conflict=1 noAddress=1");
  } finally {
    await context.close();
  }
});
