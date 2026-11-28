import type { Page } from "@playwright/test";
import type { VisitCoordinationDetailResponse } from "../../src/lib/api/contracts/visit.schema";
import { forceCheck, loginViaUi, pageApi, type Member } from "./flows";
import { expect } from "./test";

export async function verifyFollowUpForConfirmedVisit(
  broker: Page,
  publicPage: Page,
  actor: Member,
  coordinationUrl: string,
  day: string,
) {
  const weekday = new Intl.DateTimeFormat("ko-KR", {
    weekday: "long",
    timeZone: "Asia/Seoul",
  }).format(new Date(`${day}T12:00:00+09:00`));
  await forceCheck(publicPage.getByRole("checkbox", { name: weekday, exact: true }));
  await publicPage.getByLabel("선호 시작 시간").fill("15:00");
  await publicPage.getByLabel("선호 종료 시간").fill("16:00");
  await forceCheck(publicPage.getByLabel("기본 방문 선호 저장 안내를 확인했습니다. (필수)"));
  await publicPage.getByRole("button", { name: "선호 저장", exact: true }).click();
  await expect(publicPage.getByText("기본 선호를 저장했습니다.")).toBeVisible();

  await loginViaUi(broker, actor.email, /\/(home|billing)$/);
  const previousId = coordinationUrl.split("/").at(-1);
  const previousPath = `/api/visit-coordinations/${previousId}`;
  const confirmed = await pageApi<VisitCoordinationDetailResponse>(broker, "GET", previousPath);
  expect(confirmed.status).toBe(200);
  expect(confirmed.body.status).toBe("CONFIRMED");
  expect(confirmed.body.scheduleItems).toHaveLength(1);

  const propertyName = "후속 조율 새 매물";
  await broker.goto("/properties/new");
  await broker.getByLabel(/^매물명/).fill(propertyName);
  await broker.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: "아파트" });
  await broker.getByLabel("매물 주소").fill("서울특별시 종로구 시험로 85");
  await broker.getByLabel("담당 공인중개사").selectOption({ label: actor.name });
  await broker.getByRole("button", { name: "활성 등록" }).click();
  await expect(broker).toHaveURL(/\/properties\/\d+$/);

  await broker.goto(coordinationUrl);
  await broker.getByRole("link", { name: confirmed.body.customerName, exact: true }).click();
  await expect(broker).toHaveURL(new RegExp(`/customers/${confirmed.body.customerId}$`));
  await broker.getByRole("link", { name: "방문 조율 시작" }).click();
  await expect(broker).toHaveURL(
    new RegExp(`/coordinations/new\\?customerId=${confirmed.body.customerId}$`),
  );
  await broker.getByRole("checkbox", { name: `${propertyName} 선택` }).check({ force: true });
  await broker.getByLabel("방문 가능 시작일").fill(day);
  await broker.getByLabel("방문 가능 종료일").fill(day);
  await broker.getByRole("button", { name: "조율 만들기" }).click();
  await expect(broker).toHaveURL(/\/coordinations\/\d+$/);
  const followUpId = new URL(broker.url()).pathname.split("/").at(-1);
  expect(followUpId).not.toBe(previousId);
  const followUpPath = `/api/visit-coordinations/${followUpId}`;

  await broker.getByRole("button", { name: "고객 링크 발급" }).click();
  const followUpLink = broker.getByLabel("발급된 링크");
  await expect(followUpLink).toBeVisible();
  await publicPage.goto(new URL(await followUpLink.inputValue()).pathname);
  await publicPage.getByRole("button", { name: "기본 선호를 이번 요청에 표시하기" }).click();
  await expect(publicPage.getByText(/기본 선호.*표시했습니다/)).toBeVisible();
  await expect(publicPage.getByRole("button", { name: "15:00", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(publicPage.getByRole("button", { name: "15:30", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(publicPage.getByRole("button", { name: "가능한 시간 제출" })).toBeVisible();

  const pending = await pageApi<VisitCoordinationDetailResponse>(broker, "GET", followUpPath);
  expect(pending.status).toBe(200);
  expect(pending.body.customerId).toBe(confirmed.body.customerId);
  expect(pending.body.candidateProperties.map((property) => property.propertyName)).toEqual([
    propertyName,
  ]);
  expect(pending.body.status).toBe("TIME_COLLECTING");
  expect(pending.body.customerRespondedAt).toBeNull();
  expect(pending.body.customerTimeSlots).toEqual([]);

  const original = await pageApi<VisitCoordinationDetailResponse>(broker, "GET", previousPath);
  expect(original.status).toBe(200);
  expect(original.body.status).toBe("CONFIRMED");
  expect(original.body.version).toBe(confirmed.body.version);
  expect(original.body.confirmedScheduleVersion).toBe(confirmed.body.confirmedScheduleVersion);
  expect(original.body.scheduleItems).toEqual(confirmed.body.scheduleItems);
}
