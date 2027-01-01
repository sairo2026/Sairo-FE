import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page, Request } from "@playwright/test";
import { FRONT_ORIGIN, requireEnv } from "./env";
import { pageApi } from "./flows";
import { sqlRows } from "./tenancy-db";
import { expect } from "./test";

type Photo = { photoId: number; objectKey: string; sortOrder: number };

export async function verifyPhotoParts(page: Page, propertyId: number) {
  expect(process.env.E2E_VERIFY_WORK_JOURNEYS).toBe("1");
  expect(process.env.NEXT_PUBLIC_PROPERTY_PHOTO_PARTS_ENABLED).toBe("true");
  expect(process.env.E2E_DB_CONTAINER).toBe("sairo-launch-postgres");
  expect(process.env.E2E_DB_NAME).toBe("sairo_launch_e2e");
  expect(Number.isSafeInteger(propertyId) && propertyId > 0).toBe(true);
  const dir = requireEnv("E2E_PHOTO_DIR");
  const path = `/api/properties/${propertyId}`;
  const root = `${path}/photos/uploads`;
  const input = page.getByLabel("사진 파일 선택");
  const readPhotos = async () => {
    const detail = await pageApi<{ photos: Photo[] }>(page, "GET", path);
    expect(detail.status).toBe(200);
    return detail.body.photos.map(({ photoId, objectKey, sortOrder }) => ({
      photoId,
      objectKey,
      sortOrder,
    }));
  };
  // 앞선 일반 폼 전송 한 장도 목록과 DB에 그대로 남아야 한다.
  await expect(page.getByText("1 / 20장", { exact: true })).toBeVisible();
  const expected = await readPhotos();
  expect(expected).toHaveLength(1);
  const keys = new Set<string>();
  for (const size of [4_000_001, 10_485_760]) {
    const file = join(dir, `${size}.png`);
    const original = readFileSync(file);
    expect(original.length).toBe(size);
    const sha256 = createHash("sha256").update(original).digest("hex");
    const requests: Request[] = [];
    const track = (request: Request) => {
      if (
        request.method() === "POST" &&
        new URL(request.url()).pathname.startsWith(path + "/photos")
      ) {
        requests.push(request);
      }
    };
    await expect(input).toBeEnabled();
    page.on("request", track);
    try {
      const completed = page.waitForResponse(
        (response) =>
          response.url() === FRONT_ORIGIN + root + "/complete" &&
          response.request().method() === "POST",
        { timeout: 60_000 },
      );
      await input.setInputFiles(file);
      const response = await completed;
      expect(response.status()).toBe(201);
      const { photoId, objectKey, sortOrder } = (await response.json()) as Photo;
      expect(Number.isSafeInteger(photoId) && photoId > 0).toBe(true);
      expect(objectKey).toMatch(new RegExp(`^properties/${propertyId}/.+\\.png$`));
      expect(expected.some((p) => p.photoId === photoId || p.objectKey === objectKey)).toBe(false);
      expected.push({ photoId, objectKey, sortOrder });
      await expect(page.getByText(`${expected.length} / 20장`, { exact: true })).toBeVisible();
      await expect(input).toBeEnabled();
      await expect(page.getByRole("button", { name: "등록된 사진을 확인했습니다" })).toHaveCount(0);
      const parts = Math.ceil(size / 3_145_728);
      expect(requests).toHaveLength(parts + 1);
      const key = response.request().headers()["idempotency-key"] ?? "";
      expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(keys.has(key)).toBe(false);
      keys.add(key);
      for (const [index, request] of requests.entries()) {
        const isPart = index < parts;
        const target = isPart ? `/parts/${index}?size=${size}` : "/complete";
        expect(request.url()).toBe(FRONT_ORIGIN + root + target);
        expect((await request.response())?.status()).toBe(isPart ? 204 : 201);
        const headers = request.headers();
        expect(headers["content-type"]).toBe(
          isPart ? "application/octet-stream" : "application/json",
        );
        expect(headers["idempotency-key"] === key && Boolean(headers["x-xsrf-token"])).toBe(true);
      }
      expect(response.request().postDataJSON()).toEqual({ size, sha256 });
      // 작은 원본의 부가 청크는 고정한 서버 버전의 보존 규칙과 대조한다. 10 MiB 원본은 저장 후에도 완전히 동일해야 한다.
      const sanitized = readFileSync(join(dir, `${size}.expected`), "utf8");
      const stored = readFileSync(join(dir, `stored-${photoId}`), "utf8");
      expect(stored).toBe(sanitized);
      expect(stored === `${size} ${sha256}`).toBe(size === 10_485_760);
      expect(await readPhotos()).toEqual(expected);
      expect(
        sqlRows<Photo>(`SELECT id AS "photoId", object_key AS "objectKey", sort_order AS "sortOrder"
                FROM property_photo WHERE property_id = ${propertyId} ORDER BY sort_order, id`),
      ).toEqual(expected);
    } finally {
      page.off("request", track);
    }
  }
  await verifyBrokenPart(page, propertyId, join(dir, "10485760.png"), expected);
  console.log("SAIRO-EVIDENCE PHOTO-PARTS original=2 storage=2 list=3 db=3");
}

/** 두 번째 조각을 보내다 연결이 끊기면 사진이 생기지 않고, 완료를 부르지 않으며, 보낸 조각을 취소한다. */
async function verifyBrokenPart(page: Page, propertyId: number, file: string, expected: Photo[]) {
  const root = `/api/properties/${propertyId}/photos/uploads`;
  const sent: string[] = [];
  let isBreaking = true;
  // 가로채기를 풀면(unroute) 그때 오가던 요청이 두 번 처리될 수 있어, 확인이 끝나면 풀지 않고 지나가게만 한다.
  await page.route(`**${root}/**`, async (route) => {
    if (!isBreaking) return route.fallback();
    const step = new URL(route.request().url()).pathname.slice(root.length + 1);
    sent.push(step);
    if (step === "parts/1") await route.abort("connectionreset");
    else await route.fallback();
  });
  const cancelled = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `${root}/cancel`,
  );
  await page.getByLabel("사진 파일 선택").setInputFiles(file);
  expect((await cancelled).ok()).toBe(true);
  await expect(
    page.getByText(/사진의 저장 여부가 확인되지 않았습니다|올리지 못했습니다/).first(),
  ).toBeVisible();
  isBreaking = false;
  expect(sent).toEqual(["parts/0", "parts/1", "cancel"]);
  expect(
    sqlRows<Photo>(`SELECT id AS "photoId", object_key AS "objectKey", sort_order AS "sortOrder"
            FROM property_photo WHERE property_id = ${propertyId} ORDER BY sort_order, id`),
  ).toEqual(expected);
}
