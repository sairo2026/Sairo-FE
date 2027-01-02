import { expectCountBody } from "./support/count";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import type { Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { publishConsentDocuments } from "./support/consent-docs";
import { clockOffsetMs } from "./support/env";
import { sqlExec, sqlRows } from "./support/tenancy-db";
import { verifyPhotoParts } from "./support/photo-parts";
import { PNG_BYTES } from "./support/files";
import { pageApi, pickVisitCandidate, pickVisitCustomer, PASSWORD } from "./support/flows";
import { captureEvidence, ensureWorld, loginAs, type JourneyWorld } from "./support/journey-world";

// 여정 10·28·29·33: 계약 초안·체결·상태 변경, 파일 올리기·내려받기와 다른 사무소 차단,
// 자료 이전·내보내기, 다른 사무소 자료의 화면 단위 격리.

test.describe.configure({ mode: "serial", timeout: 240_000 });
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });

const RUN = Date.now().toString(36).slice(-5);
const PROPERTY_NAME = `여정계약매물${RUN}`;
const CUSTOMER_NAME = `여정격리고객${RUN}`;
const CONTRACT_PARTY = "여정매도인";
const IMPORT_NAMES = [`여정이전고객가${RUN}`, `여정이전고객나${RUN}`] as const;
const PDF_BYTES = Buffer.from(
  `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n% journey ${RUN}\n`,
);

let world: JourneyWorld;
const ids = {
  property: 0,
  photo: 0,
  customer: 0,
  contract: 0,
  coordination: 0,
  inquiry: 0,
  attachment: 0,
};

function responseFor(page: Page, method: string, path: RegExp | string) {
  return page.waitForResponse((r: Response) => {
    const url = new URL(r.url());
    return (
      r.request().method() === method &&
      (typeof path === "string" ? url.pathname === path : path.test(url.pathname))
    );
  });
}

function seoulParts(offsetMs = 0): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(Date.now() + clockOffsetMs() + offsetMs));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
  };
}

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
});

test("여정 10 매물의 계약 초안을 만들고 체결 등록한 뒤 상태를 바꾼다", async ({ browser }) => {
  test.setTimeout(300_000);
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    await page.goto("/properties/new");
    await page.getByLabel(/^매물명/).fill(PROPERTY_NAME);
    await page.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: "아파트" });
    await page.getByLabel("매물 주소").fill(`서울특별시 종로구 여정로 ${RUN}`);
    await page.getByLabel("담당자").selectOption({ label: world.a.owner.name });
    const createdProperty = responseFor(page, "POST", "/api/properties");
    await page.getByRole("button", { name: "활성 등록" }).click();
    expect((await createdProperty).status()).toBe(201);
    await expect(page).toHaveURL(/\/properties\/\d+$/, { timeout: 20_000 });
    ids.property = Number(new URL(page.url()).pathname.split("/").at(-1));

    await page.goto(`/contracts/new?propertyId=${ids.property}`);
    await expect(page.getByRole("heading", { name: "계약 등록" })).toBeVisible();
    await page.getByLabel(/거래 유형/).selectOption("SALE");
    await page.getByLabel(/담당자/).selectOption({ label: world.a.owner.name });
    const draft = responseFor(page, "POST", `/api/properties/${ids.property}/contracts/drafts`);
    await page.getByRole("button", { name: "초안 저장" }).click();
    const draftResponse = await draft;
    expect(draftResponse.status()).toBe(201);
    ids.contract = ((await draftResponse.json()) as { contractId: number }).contractId;
    await expect(page).toHaveURL(new RegExp(`/contracts/${ids.contract}$`));
    const states = page.getByRole("list", { name: "계약 세 가지 상태" });
    await expect(states).toContainText("초안");
    const asDraft = await pageApi<{ contractStatus: string }>(
      page,
      "GET",
      `/api/contracts/${ids.contract}`,
    );
    expect(asDraft.body.contractStatus).toBe("DRAFT");

    await page.getByRole("link", { name: "초안 수정" }).click();
    await expect(page).toHaveURL(new RegExp(`/contracts/${ids.contract}/edit$`));
    const yesterday = seoulParts(-86_400_000).date;
    await page.getByLabel("체결일", { exact: true }).fill(yesterday);
    await page.getByLabel("매도·임대인 1 이름").fill(CONTRACT_PARTY);
    await page.getByLabel("매수·임차인 1 이름").fill("여정매수인");
    await page.getByLabel("매매가 (원)", { exact: true }).fill("450000000");
    await page.getByLabel("잔금 예정일", { exact: true }).fill(seoulParts(30 * 86_400_000).date);
    const signed = responseFor(page, "POST", `/api/contracts/${ids.contract}/sign`);
    await page.getByRole("button", { name: "체결 등록" }).click();
    expect((await signed).status()).toBe(200);
    await expect(page).toHaveURL(new RegExp(`/contracts/${ids.contract}$`));
    await expect(states).toContainText("체결");
    const asSigned = await pageApi<{
      contractStatus: string;
      salePrice: number;
      signedDate: string;
    }>(page, "GET", `/api/contracts/${ids.contract}`);
    expect(asSigned.body).toMatchObject({ contractStatus: "SIGNED", signedDate: yesterday });

    await page.goto("/contracts");
    const row = page
      .getByRole("table", { name: "계약 목록" })
      .getByRole("row")
      .filter({
        has: page.locator(`a[href="/contracts/${ids.contract}"]`),
      });
    await expect(row).toContainText("체결");
    await captureEvidence(page, "j10-contract-list-signed.png");

    if (
      process.env.E2E_VERIFY_PHOTO_PARTS === "1" &&
      process.env.E2E_VERIFY_DOCUMENT_PARTS !== "1"
    ) {
      await test.step("서류 나눠 올리기를 켜지 않은 배포는 4MB가 넘는 서류를 보내기 전에 막는다", async () => {
        const sent: string[] = [];
        const note = (request: { method(): string; url(): string }) => {
          const { pathname } = new URL(request.url());
          if (request.method() !== "GET" && pathname.startsWith(`/api/contracts/${ids.contract}/`))
            sent.push(`${request.method()} ${pathname}`);
        };
        await page.goto(`/contracts/${ids.contract}/documents`);
        await page.getByRole("button", { name: "+ 서류 올리기" }).click();
        const upload = page.getByRole("dialog");
        await upload.getByLabel("서류 종류").selectOption("SALES_CONTRACT");
        await upload.locator("#document-file").setInputFiles({
          name: `contract-${RUN}.pdf`,
          mimeType: "application/pdf",
          buffer: Buffer.concat([PDF_BYTES, Buffer.alloc(4_000_001 - PDF_BYTES.length, "%")]),
        });
        await upload.getByLabel("작성일").fill(yesterday);
        await upload.getByLabel("교부일").fill(yesterday);
        await upload
          .getByLabel("주민등록번호 등 개인정보 포함 여부를 확인했습니다")
          .check({ force: true });
        page.on("request", note);
        try {
          await upload.getByRole("button", { name: "올리기", exact: true }).click();
          await expect(upload.getByText("파일은 한 개에 4MB 이하여야 합니다.")).toBeVisible();
        } finally {
          page.off("request", note);
        }
        expect(sent).toEqual([]);
        console.log("SAIRO-EVIDENCE DOCUMENT-LIMIT refused before sending");
      });
    }

    if (process.env.E2E_VERIFY_DOCUMENT_PARTS === "1") {
      await test.step("한 요청에 담을 수 없는 계약 서류를 나눠 올린다", async () => {
        const size = 6 * 1024 * 1024 + 1;
        const uploads = `/api/contracts/${ids.contract}/document-uploads`;
        const parts: number[] = [];
        const note = (response: Response) => {
          const { pathname } = new URL(response.url());
          if (response.request().method() === "PUT" && pathname.startsWith(`${uploads}/`))
            parts.push(response.status());
        };
        await page.goto(`/contracts/${ids.contract}/documents`);
        await page.getByRole("button", { name: "+ 서류 올리기" }).click();
        const upload = page.getByRole("dialog");
        await upload.getByLabel("서류 종류").selectOption("SALES_CONTRACT");
        await upload.locator("#document-file").setInputFiles({
          name: `contract-${RUN}.pdf`,
          mimeType: "application/pdf",
          buffer: Buffer.concat([PDF_BYTES, Buffer.alloc(size - PDF_BYTES.length, "%")]),
        });
        await upload.getByLabel("작성일").fill(yesterday);
        await upload.getByLabel("교부일").fill(yesterday);
        await upload
          .getByLabel("주민등록번호 등 개인정보 포함 여부를 확인했습니다")
          .check({ force: true });
        page.on("response", note);
        try {
          const started = responseFor(page, "POST", uploads);
          const submitted = responseFor(page, "POST", `/api/contracts/${ids.contract}/documents`);
          await upload.getByRole("button", { name: "올리기", exact: true }).click();
          expect((await started).status()).toBe(201);
          // 서버는 조각을 이어 붙인 파일의 해시가 화면이 보낸 원본 해시와 같을 때만 201로 받는다.
          expect((await submitted).status()).toBe(201);
        } finally {
          page.off("response", note);
        }
        expect(parts).toEqual([204, 204, 204]);
        await expect(upload).toBeHidden();
        await expect(page.getByText("문서 버전 1")).toBeVisible();
        console.log("SAIRO-EVIDENCE DOCUMENT-PARTS parts=3 submitted=1");
      });
    }

    await page.goto(`/contracts/${ids.contract}`);
    await page.getByRole("button", { name: "상태 변경" }).first().click();
    const dialog = page.getByRole("dialog", { name: "계약 상태 변경" });
    await dialog.getByLabel("바꿀 상태").selectOption({ label: "취소" });
    const effective = seoulParts(-5 * 60_000);
    await dialog.getByLabel("실제 효력 날짜").fill(effective.date);
    await dialog.getByLabel("실제 효력 시간").fill(effective.time);
    await dialog.getByLabel("사유", { exact: true }).fill("여정 시험의 매수인 사정 취소");
    const changed = responseFor(page, "PATCH", `/api/contracts/${ids.contract}/status`);
    await dialog.getByRole("button", { name: "상태 변경" }).click();
    expect((await changed).status()).toBe(200);
    await expect(dialog).toBeHidden();
    await expect(states).toContainText("취소");
    const history = await pageApi<{ items: { toStatus: string; track?: string }[] }>(
      page,
      "GET",
      `/api/contracts/${ids.contract}/status-history`,
    );
    expect(history.status).toBe(200);
    expect(JSON.stringify(history.body)).toContain("CANCELLED");
    const asCancelled = await pageApi<{ contractStatus: string }>(
      page,
      "GET",
      `/api/contracts/${ids.contract}`,
    );
    expect(asCancelled.body.contractStatus).toBe("CANCELLED");
    await captureEvidence(page, "j10-contract-cancelled.png");
    console.log(`J10 contractId=${ids.contract} propertyId=${ids.property}`);
  } finally {
    await context.close();
  }
});

test("여정 28 파일을 올리고 같은 바이트로 내려받으며 다른 사무소와 다른 사용자는 받을 수 없다", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    await test.step("문의 첨부 PDF를 올리고 내려받아 바이트를 비교한다", async () => {
      await page.goto("/support/new");
      await page.getByLabel(/^문의 유형/).selectOption("BUG");
      await page.getByLabel(/^문의 내용/).fill(`여정 첨부 시험 ${RUN}`);
      const created = responseFor(page, "POST", "/api/support-inquiries");
      await page.getByRole("button", { name: "문의 접수" }).click();
      expect((await created).status()).toBe(201);
      await expect(page).toHaveURL(/\/support\/\d+/);
      ids.inquiry = Number(new URL(page.url()).pathname.split("/").at(-1));
      const uploaded = responseFor(
        page,
        "POST",
        `/api/support-inquiries/${ids.inquiry}/attachments`,
      );
      await page.locator("#inquiry-attachment").setInputFiles({
        name: `journey-${RUN}.pdf`,
        mimeType: "application/pdf",
        buffer: PDF_BYTES,
      });
      const upload = await uploaded;
      expect(upload.status()).toBe(201);
      const body = (await upload.json()) as { attachmentId: number; sizeBytes: number };
      ids.attachment = body.attachmentId;
      expect(body.sizeBytes).toBe(PDF_BYTES.length);
      const link = page.getByRole("link", { name: "내려받기" });
      await expect(async () => {
        await page.reload();
        await expect(link).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      const downloading = page.waitForEvent("download");
      await link.click();
      const download = await downloading;
      expect(download.suggestedFilename()).toBe(`journey-${RUN}.pdf`);
      const saved = await download.path();
      expect(Buffer.compare(readFileSync(saved), PDF_BYTES)).toBe(0);
      const direct = await context.request.get(
        `${new URL(page.url()).origin}/api/support-inquiries/${ids.inquiry}/attachments/${ids.attachment}`,
      );
      expect(direct.status()).toBe(200);
      expect(direct.headers()["content-type"]).toContain("application/pdf");
      expect(direct.headers()["content-disposition"]).toContain("attachment");
      expect(Buffer.compare(await direct.body(), PDF_BYTES)).toBe(0);
      await captureEvidence(page, "j28-attachment-ready.png");
    });

    await test.step("매물 사진을 올리면 원본 그대로 저장 키가 생긴다", async () => {
      await page.goto(`/properties/${ids.property}/edit`);
      const uploaded = responseFor(page, "POST", `/api/properties/${ids.property}/photos`);
      await page.getByLabel("사진 파일 선택").setInputFiles({
        name: "journey.png",
        mimeType: "image/png",
        buffer: PNG_BYTES,
      });
      const photo = await uploaded;
      expect(photo.status()).toBe(201);
      const body = (await photo.json()) as { photoId: number; objectKey: string; url: string };
      expect(body.objectKey).toMatch(new RegExp(`^properties/${ids.property}/.+\\.png$`));
      ids.photo = body.photoId;
      const detail = await pageApi<{ photos?: { photoId: number }[] }>(
        page,
        "GET",
        `/api/properties/${ids.property}`,
      );
      expect(JSON.stringify(detail.body)).toContain(String(body.photoId));
      console.log(`J28 photoId=${body.photoId} url host=${new URL(body.url).host}`);
    });

    if (process.env.E2E_VERIFY_PHOTO_PARTS === "1") {
      await test.step("분할 전송한 사진의 원본과 저장 결과를 대조한다", async () => {
        await verifyPhotoParts(page, ids.property);
      });
    }

    await test.step("월 결산 CSV를 화면에서 내려받는다", async () => {
      if (clockOffsetMs() !== 0) {
        // 서버는 사무소 생성 시각을 실제 시각으로 저장한다. 업무 시계와 달이 다르면 생성 전 달로 거절하므로
        // 일회용 DB의 합성 사무소만 업무 시계에 맞춘다.
        expect(process.env.E2E_DB_CONTAINER).toBe("sairo-launch-postgres");
        expect(process.env.E2E_DB_NAME).toBe("sairo_launch_e2e");
        expect(Number.isSafeInteger(world.a.officeId)).toBe(true);
        sqlExec(
          `UPDATE office SET created_at = LEAST(created_at, now() + interval '${clockOffsetMs()} milliseconds') WHERE id = ${world.a.officeId}`,
        );
      }
      const early = await context.request.get(
        `${new URL(page.url()).origin}/api/settlements/2000-01`,
      );
      expect(early.status(), "사무소를 만들기 전 달은 계속 거절한다").toBe(400);
      const reads: string[] = [];
      const note = (response: Response) => {
        const path = new URL(response.url()).pathname;
        if (/^\/api\/(settlements|auth\/context)/.test(path))
          reads.push(`${path} ${response.status()}`);
      };
      page.on("response", note);
      await page.goto("/settlements");
      const button = page.getByRole("button", { name: "CSV 내려받기" });
      try {
        await expect(button).toBeVisible();
      } catch (error) {
        // 합성 사무소의 화면이라 안내 문구와 응답 상태만 남긴다.
        const alerts = await page.locator("main [role=alert], main [role=status]").allInnerTexts();
        console.log(
          `SAIRO-EVIDENCE settlement path=${new URL(page.url()).pathname} reads=${reads.join(",")} notices=${alerts.join("|").slice(0, 300)}`,
        );
        throw error;
      } finally {
        page.off("response", note);
      }
      const downloading = page.waitForEvent("download");
      await button.click();
      const download = await downloading;
      const text = readFileSync(await download.path(), "utf-8");
      expect(text.split(/\r?\n/)[0]).toMatch(/^yearMonth,/);
      expect(download.suggestedFilename()).toMatch(/^settlement-\d{4}-\d{2}\.csv$/);
    });
  } finally {
    await context.close();
  }

  await test.step("같은 사무소의 다른 사용자와 다른 사무소 대표는 첨부를 받을 수 없다", async () => {
    for (const email of [world.deputy.email, world.b.owner.email]) {
      const other = await loginAs(browser, email);
      try {
        const denied = await other.context.request.get(
          `${new URL(other.page.url()).origin}/api/support-inquiries/${ids.inquiry}/attachments/${ids.attachment}`,
        );
        expect(denied.status(), email).toBe(404);
        expect(Buffer.compare(await denied.body(), PDF_BYTES)).not.toBe(0);
      } finally {
        await other.context.close();
      }
    }
    const ownerB = await loginAs(browser, world.b.owner.email);
    try {
      const photo = await pageApi(ownerB.page, "GET", `/api/properties/${ids.property}`);
      expect(photo.status).toBe(404);
    } finally {
      await ownerB.context.close();
    }
  });
});

test("여정 29 CSV 자료 가져오기를 실행하고 고객 표 내보내기를 만든다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  // Leave office A's consent history untouched for the subsequent privacy journey.
  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    const consentPath = "/api/offices/current/subprocessing-consent";
    const readConsent = () =>
      pageApi<{
        enabled: boolean;
        open: boolean;
        restricted: boolean;
        canManage: boolean;
        current?: { noticeVersion: string; providerListVersion: string };
        copy: { version: string };
        purposes: { requirement: string; purposeCode: string }[];
      }>(page, "GET", consentPath);
    let consent = await readConsent();
    expect(consent.status).toBe(200);
    if (consent.body.enabled) {
      if (!consent.body.open) {
        await publishConsentDocuments(
          browser,
          request,
          {
            version: `IMPORT-${RUN}`,
            noticeFirstLine: "CSV 격리 검증용 처리위탁 안내",
            providerFirstLine: "CSV 격리 검증용 수탁사 목록",
          },
          (step, status) => console.log(`SAIRO-EVIDENCE CSV consent ${step} HTTP ${status}`),
        );
        consent = await readConsent();
      }
      expect(consent.status).toBe(200);
      expect(consent.body.open).toBe(true);
      expect(consent.body.canManage).toBe(true);
      const { current, copy, purposes } = consent.body;
      if (!current) throw new Error("The isolated consent documents are not active");
      const purposeCodes = purposes
        .filter((purpose) => purpose.requirement === "REQUIRED")
        .map((purpose) => purpose.purposeCode);
      expect(purposeCodes.length).toBeGreaterThan(0);
      expect(
        (
          await pageApi(page, "POST", consentPath, {
            noticeVersion: current.noticeVersion,
            providerListVersion: current.providerListVersion,
            copyVersion: copy.version,
            purposeCodes,
          })
        ).status,
      ).toBe(200);
      expect((await readConsent()).body.restricted).toBe(false);
    }
    const received: { id: number; name: string; phone: string; memo: string }[] = [];
    let batchId = 0;
    await test.step("CSV를 올리고 매핑·미리보기·실행으로 고객 2명을 만든다", async () => {
      const digits = String(Date.now()).slice(-8);
      const memo = `다른탭매핑확인${RUN}`;
      const csv = `고객번호,고객명,연락처,이관참고
J-${RUN}-1,${IMPORT_NAMES[0]},010-${digits.slice(0, 4)}-${digits.slice(4)},${memo}
J-${RUN}-2,${IMPORT_NAMES[1]},010-${digits.slice(4)}-${digits.slice(0, 4)},
`;
      await page.goto("/import");
      await page.getByLabel("가져올 자료").selectOption("CUSTOMER");
      await page.locator("#import-file").setInputFiles({
        name: `journey-${RUN}.csv`,
        mimeType: "text/csv",
        buffer: Buffer.from(csv, "utf-8"),
      });
      const [upload] = await Promise.all([
        responseFor(page, "POST", "/api/import-batches"),
        page.getByRole("button", { name: "올리고 매핑하러 가기" }).click(),
      ]);
      expect(upload.status()).toBeLessThan(300);
      console.log("SAIRO-EVIDENCE tabular import POST accepted");
      batchId = ((await upload.json()) as { batchId: number }).batchId;
      await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`));
      await page.getByLabel("원본 시스템 이름").fill(`journey-${RUN}`);
      const mappingColumnName = "이관참고 열에 연결할 사이로 항목";
      // 보존 기능이 있는 서버는 '연결 안 함'이 없고 '제외(가져오지 않음)'로 같은 상태를 만든다.
      const mappingSelect = page.getByLabel(mappingColumnName);
      await expect(mappingSelect).toBeVisible();
      const hasUnmappedOption = (await mappingSelect.locator('option[value=""]').count()) > 0;
      await mappingSelect.selectOption(hasUnmappedOption ? "" : "__EXCLUDE__");
      const mapped = responseFor(page, "PUT", `/api/import-batches/${batchId}/mapping`);
      await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
      expect((await mapped).status()).toBe(200);
      console.log("SAIRO-EVIDENCE tabular import mapping accepted");
      await expect(page.getByText("매핑을 저장했습니다. 미리보기를 확인해 주세요.")).toBeVisible();
      const normalized = page
        .getByRole("table", { name: "미리보기 행" })
        .getByRole("row", { name: /2행/ })
        .getByRole("cell")
        .nth(2);
      await expect(normalized).toBeVisible();
      await expect(normalized).not.toContainText(memo);
      await page.getByRole("button", { name: "가져오기 실행" }).click();
      const confirm = page.getByRole("dialog", { name: "가져오기를 실행하시겠습니까?" });
      const batchPath = `/api/import-batches/${batchId}`;
      const staleVersion = ((await (await mapped).json()) as { version: number }).version;
      const readQuota = async () => {
        const quota = await pageApi<{ remainingThisMonth: number }>(
          page,
          "GET",
          "/api/import-batches",
        );
        expect(quota.status).toBe(200);
        expect(quota.body.remainingThisMonth).toBeGreaterThan(0);
        return quota.body.remainingThisMonth;
      };
      const quotaBefore = await readQuota();
      const secondTab = await context.newPage();
      let latestVersion: number;
      try {
        await secondTab.goto(`/import/${batchId}`);
        await secondTab.getByLabel("원본 시스템 이름").fill(`journey-${RUN}-tab`);
        await secondTab.getByLabel(mappingColumnName).selectOption("customerMemo");
        const mapping = secondTab.getByRole("button", { name: "매핑 확정하고 미리보기" });
        let saves = 0;
        secondTab.on("request", (request) => {
          if (
            request.method() === "PUT" &&
            new URL(request.url()).pathname === `${batchPath}/mapping`
          ) {
            saves += 1;
          }
        });
        const saved = responseFor(secondTab, "PUT", `${batchPath}/mapping`);
        await mapping.dblclick();
        const current = await saved;
        expect(current.status()).toBe(200);
        latestVersion = ((await current.json()) as { version: number }).version;
        expect(latestVersion).toBeGreaterThan(staleVersion);
        await expect(secondTab.getByRole("button", { name: "가져오기 실행" })).toBeEnabled();
        expect(saves).toBe(1);
      } finally {
        await secondTab.close();
      }

      const staleExecution = responseFor(page, "POST", `${batchPath}/execute`);
      await confirm.getByRole("button", { name: "실행", exact: true }).click();
      const conflict = await staleExecution;
      expect(conflict.request().headers()["if-match"]).toBe(String(staleVersion));
      expect(conflict.status()).toBe(409);
      expect(await readQuota()).toBe(quotaBefore);

      await expect(normalized).toContainText(memo);
      // 다른 탭의 새 미리보기만으로는 기존 탭의 열 연결을 승인하지 않는다.
      const runImport = page.getByRole("button", { name: "가져오기 실행" });
      await expect(runImport).toBeDisabled();
      await page.getByRole("button", { name: "최신 매핑 불러오기" }).click();
      await expect(mappingSelect).toHaveValue("customerMemo");
      await expect(normalized).toContainText(memo);
      await expect(runImport).toBeEnabled();
      await runImport.click();
      const executed = responseFor(page, "POST", `${batchPath}/execute`);
      await confirm.getByRole("button", { name: "실행", exact: true }).click();
      const execution = await executed;
      expect(execution.request().headers()["if-match"]).toBe(String(latestVersion));
      expect(execution.status()).toBeLessThan(300);
      console.log("SAIRO-EVIDENCE import single save, two-tab version conflict and quota passed");
      await expect(page.getByText(/전체 2건 중 성공 2건, 실패 0건/)).toBeVisible({
        timeout: 30_000,
      });
      await captureEvidence(page, "j29-import-result.png");
      const detail = await pageApi<{
        status: string;
        counts: { total: number; succeeded: number };
      }>(page, "GET", `/api/import-batches/${batchId}`);
      expect(detail.body).toMatchObject({
        status: "COMPLETED",
        counts: { total: 2, succeeded: 2 },
      });
      for (const name of IMPORT_NAMES) {
        const found = await pageApi<{ items: { name: string; customerId: number }[] }>(
          page,
          "POST",
          "/api/customers/slice",
          { criteria: { keyword: name }, page: 0, size: 25 },
        );
        expect(found.status).toBe(200);
        const imported = found.body.items.find((item) => item.name === name);
        if (!imported) throw new Error("이전한 고객이 검색 결과에 없습니다.");
        received.push({
          id: imported.customerId,
          name,
          phone: "010" + (name === IMPORT_NAMES[0] ? digits : digits.slice(4) + digits.slice(0, 4)),
          memo: name === IMPORT_NAMES[0] ? memo : "",
        });
        if (name === IMPORT_NAMES[0]) {
          const customer = await pageApi<{ memo?: string }>(
            page,
            "GET",
            `/api/customers/${imported.customerId}`,
          );
          expect(customer.status).toBe(200);
          expect(customer.body.memo).toBe(memo);
        }
      }
      await page.goto("/customers");
      await expect(page.getByText(IMPORT_NAMES[0]).first()).toBeVisible();
      console.log(`J29 batchId=${batchId}`);
    });

    await test.step("고객 표 내보내기를 만들고 완료 상태와 내려받기 주소를 확인한다", async () => {
      await page.goto("/exports");
      await page.getByRole("radio", { name: "표 선택" }).check({ force: true });
      await page
        .getByRole("group", { name: "내보낼 표" })
        .getByLabel("고객", { exact: true })
        .check({ force: true });
      const created = responseFor(page, "POST", "/api/exports");
      await page.getByRole("button", { name: "내보내기 만들기" }).click();
      const response = await created;
      expect(response.status()).toBe(201);
      const { exportId } = (await response.json()) as { exportId: number };
      await expect(page.getByText("내보내기가 완료되었습니다.")).toBeVisible({ timeout: 30_000 });
      const button = page.getByRole("button", { name: "파일 내려받기" });
      await expect(button).toBeVisible();
      await expect(page.locator("a[href*='/exports/']")).toHaveCount(0);
      const status = await pageApi<{ status: string; downloadUrl: string }>(
        page,
        "GET",
        `/api/exports/${exportId}`,
      );
      expect(status.body.status).toBe("COMPLETED");
      expect(new URL(status.body.downloadUrl).pathname).toMatch(
        new RegExp("exports/" + world.b.officeId + "/" + exportId + "-.+[.]zip$"),
      );
      await captureEvidence(page, "j29-export-completed.png");
      console.log(`J29 exportId=${exportId} downloadHost=${new URL(status.body.downloadUrl).host}`);
      const otherOffice = await loginAs(browser, world.a.owner.email);
      try {
        expect((await pageApi(otherOffice.page, "GET", `/api/exports/${exportId}`)).status).toBe(
          404,
        );
        expect(
          (await pageApi(otherOffice.page, "GET", `/api/import-batches/${batchId}`)).status,
        ).toBe(404);
        // 검색어의 숫자는 전화번호와도 맞춰 본다. 숫자를 뺀 이름은 반드시 0건이어야 하고,
        // 원래 이름으로 나온 고객은 번호가 우연히 맞은 A 자기 고객이어야 한다.
        for (const name of [...IMPORT_NAMES, ...IMPORT_NAMES.map((item) => item.slice(0, -5))]) {
          const found = await pageApi<{ items: { customerId: number }[] }>(
            otherOffice.page,
            "POST",
            "/api/customers/slice",
            { criteria: { keyword: name }, page: 0, size: 25 },
          );
          expect(found.status).toBe(200);
          const ids = found.body.items.map((item) => item.customerId);
          if (!/\d/.test(name)) expect(ids).toEqual([]);
          if (ids.length === 0) continue;
          expect(ids.every(Number.isSafeInteger)).toBe(true);
          const offices = sqlRows<{ office: number }>(
            `SELECT DISTINCT office_id AS office FROM customer WHERE id IN (${ids.join(",")})`,
          );
          console.log(
            `SAIRO-EVIDENCE J29 office A search -> ${ids.length} rows, offices=${JSON.stringify(offices)} own=${world.a.officeId}`,
          );
          expect(offices).toEqual([{ office: world.a.officeId }]);
          for (const { id } of received) expect(ids).not.toContain(id);
        }
      } finally {
        await otherOffice.context.close();
      }
    });
    if (process.env.E2E_STANDARD_RETURN === "1") {
      await test.step("대표 전체 회수 ZIP과 화면의 표준 엑셀 집계를 대조한다", async () => {
        const dir = process.env.E2E_RETURN_DIR;
        if (!dir || process.env.RUNNER_ENVIRONMENT !== "github-hosted")
          throw new Error("격리 경로가 없습니다.");
        await expect(page.getByText("전체 회수본의 재반입 건수 확인")).toHaveCount(0);
        const prop = { name: "회수매물" + RUN, address: "서울특별시 종로구 여정로 " + RUN };
        await page.goto("/properties/new");
        await page.getByLabel(/^매물명/).fill(prop.name);
        await page
          .getByRole("combobox", { name: "건물 카테고리" })
          .selectOption({ label: "아파트" });
        await page.getByLabel("매물 주소").fill(prop.address);
        const expanded = process.env.E2E_EXTENDED_RETURN === "1";
        let contractPropertyId: number | undefined;
        await page
          .getByLabel("담당자")
          .selectOption({ label: expanded ? "회수 시험 담당" : world.b.owner.name });
        if (expanded) {
          await page.getByRole("button", { name: "매매", exact: true }).click();
          await page.getByLabel(/^매매가/).fill("385000000");
        }
        const saved = responseFor(page, "POST", "/api/properties");
        await page.getByRole("button", { name: "활성 등록" }).click();
        expect((await saved).status()).toBe(201);
        await expect(page).toHaveURL(/\/properties\/\d+$/);
        const pid = Number(new URL(page.url()).pathname.split("/").at(-1));
        await page.goto("/properties/" + pid + "/edit");
        const photo = responseFor(page, "POST", "/api/properties/" + pid + "/photos");
        await page
          .getByLabel("사진 파일 선택")
          .setInputFiles({ name: "sample.png", mimeType: "image/png", buffer: PNG_BYTES });
        const uploaded = await photo;
        expect(uploaded.status()).toBe(201);
        const { photoId } = (await uploaded.json()) as { photoId: number };
        if (process.env.E2E_EXTENDED_RETURN === "1") {
          // 체결로 제안 상태가 바뀌어도 거래 조건이 있는 가용 매물이 따로 남아야 한다.
          await page.goto("/properties/new");
          await page.getByLabel(/^매물명/).fill("계약대조매물" + RUN);
          await page
            .getByRole("combobox", { name: "건물 카테고리" })
            .selectOption({ label: "아파트" });
          await page.getByLabel("매물 주소").fill("서울특별시 종로구 계약대조로 " + RUN);
          await page.getByLabel("담당자").selectOption({ label: world.b.owner.name });
          const createdProperty = responseFor(page, "POST", "/api/properties");
          await page.getByRole("button", { name: "활성 등록" }).click();
          expect((await createdProperty).status()).toBe(201);
          await expect(page).toHaveURL(/\/properties\/\d+$/);
          const linkedProperty = Number(new URL(page.url()).pathname.split("/").at(-1));
          contractPropertyId = linkedProperty;
          await page.goto(`/contracts/new?propertyId=${linkedProperty}`);
          await page.getByLabel(/거래 유형/).selectOption("SALE");
          await page.getByLabel(/담당자/).selectOption({ label: world.b.owner.name });
          for (const [label, customer] of [
            ["매도·임대인", IMPORT_NAMES[0]],
            ["매수·임차인", IMPORT_NAMES[1]],
          ] as const) {
            await page.getByRole("combobox", { name: label + " 1 고객 연결" }).fill(customer);
            await page
              .getByRole("listbox", { name: "고객 후보" })
              .getByRole("option")
              .filter({ hasText: customer })
              .click();
            await expect(page.getByLabel(label + " 1 이름")).toHaveValue(customer);
          }
          await page.getByLabel("체결일", { exact: true }).fill(seoulParts(-86_400_000).date);
          await page.getByLabel("매매가 (원)", { exact: true }).fill("450000000");
          await page
            .getByLabel("잔금 예정일", { exact: true })
            .fill(seoulParts(30 * 86_400_000).date);
          const signed = responseFor(page, "POST", `/api/properties/${linkedProperty}/contracts`);
          await page.getByRole("button", { name: "체결 등록" }).click();
          expect((await signed).status()).toBe(201);
          await expect(page).toHaveURL(/\/contracts\/\d+$/);
        }
        await page.goto("/exports");
        const auth = await pageApi(page, "POST", "/api/auth/step-up/password", {
          password: PASSWORD,
        });
        expect(auth.status).toBeGreaterThanOrEqual(200);
        expect(auth.status).toBeLessThan(300);
        await page.getByRole("radio", { name: /전체 자료와 첨부/ }).check({ force: true });
        const created = responseFor(page, "POST", "/api/exports");
        await page.getByRole("button", { name: "내보내기 만들기" }).click();
        const response = await created;
        expect(response.status()).toBe(201);
        const { exportId } = (await response.json()) as { exportId: number };
        expect(Number.isSafeInteger(exportId) && exportId > 0).toBe(true);
        const panel = page.getByText("전체 회수본의 재반입 건수 확인");
        await expect(panel).toBeVisible({ timeout: 60_000 });
        const other = await loginAs(browser, world.a.owner.email);
        try {
          expect((await pageApi(other.page, "GET", "/api/exports/" + exportId)).status).toBe(404);
        } finally {
          await other.context.close();
        }
        const urlPath = new RegExp(
          "^/exports/" + world.b.officeId + "/" + exportId + "-[a-f0-9-]+[.]zip$",
        );
        let served = false;
        let authorized = "";
        // 임시 저장소는 주소를 재사용한다. 재조회가 성공한 한 건에만 로컬 표식을 더한다.
        const localStatus = new URL("/api/exports/" + exportId, page.url());
        if (!["localhost", "127.0.0.1"].includes(localStatus.hostname))
          throw new Error("격리 원점 오류");
        await page.route(
          localStatus.href,
          async (route) => {
            const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 });
            if (response.status() !== 200 || route.request().method() !== "GET") {
              await route.fulfill({ response });
              return;
            }
            const data = await response.json();
            const stub = new URL(data.downloadUrl);
            if (
              data.exportId !== exportId ||
              stub.origin !== "https://storage.stub.invalid" ||
              !urlPath.test(stub.pathname)
            ) {
              await route.abort();
              return;
            }
            stub.searchParams.set("rechecked", "yes");
            authorized = stub.href;
            await route.fulfill({ response, json: { ...data, downloadUrl: authorized } });
          },
          { times: 1 },
        );
        await page.route("https://storage.stub.invalid/**", async (route) => {
          if (
            served ||
            route.request().url() !== authorized ||
            !urlPath.test(new URL(route.request().url()).pathname) ||
            route.request().method() !== "GET"
          ) {
            await route.abort();
            return;
          }
          served = true;
          await route.fulfill({
            path: join(dir, exportId + ".zip"),
            contentType: "application/zip",
            headers: { "content-disposition": 'attachment; filename="return.zip"' },
          });
        });
        const [download, fresh] = await Promise.all([
          page.waitForEvent("download", { timeout: 30_000 }),
          responseFor(page, "GET", "/api/exports/" + exportId),
          page.getByRole("button", { name: "파일 내려받기" }).click(),
        ]);
        expect(fresh.status()).toBe(200);
        expect(served && (await fresh.json()).downloadUrl === download.url()).toBe(true);
        expect(
          readFileSync(await download.path()).equals(readFileSync(join(dir, exportId + ".zip"))),
        ).toBe(true);
        console.log("SAIRO-EVIDENCE local ZIP download bytes verified");
        const run = spawnSync("python3", ["scripts/check-standard-return.py", String(exportId)], {
          input: JSON.stringify({
            customers: received,
            property: { ...prop, id: pid },
            contractPropertyId,
            photo: photoId,
            png: PNG_BYTES.toString("base64"),
          }),
          encoding: "utf8",
          timeout: 30_000,
        });
        if (run.status !== 0) {
          const at = Array.from(
            run.stderr.matchAll(/check-standard-return[.]py", line (\d+)/g),
            (m) => m[1],
          );
          throw new Error("회수본 대사 실패, 검사 위치 " + at.join(","));
        }
        const metrics: unknown = JSON.parse(run.stdout);
        if (
          !Array.isArray(metrics) ||
          metrics.length !== 5 ||
          metrics.some((n) => !Number.isSafeInteger(n) || n < 0)
        )
          throw new Error("회수본 집계 오류");
        const [customers, properties, volumes, attachments, missing] = metrics as [
          number,
          number,
          number,
          number,
          number,
        ];
        await panel.click();
        await page.getByLabel("집계 파일 선택").setInputFiles(join(dir, "manifest.json"));
        if (process.env.E2E_EXTENDED_RETURN === "1") {
          await expect(page.getByText(/고객 → 확장 매물 → 계약/)).toBeVisible();
          await expect(page.getByText(/16열 매물을 먼저/)).toBeVisible();
          await expect(page.getByText(/확장 매물 · [0-9,]+개 · 기록/)).toBeVisible();
        } else {
          await expect(
            page.getByText("재반입용 엑셀 " + volumes.toLocaleString("ko-KR") + "개", {
              exact: false,
            }),
          ).toBeVisible();
        }
        for (const [label, count] of [
          ["고객", customers],
          ["매물", properties],
        ] as const) {
          await expect(
            page.getByText(label + " · 반입용 " + count.toLocaleString("ko-KR") + "건", {
              exact: false,
            }),
          ).toBeVisible();
        }
        await expect(
          page.getByText(
            "첨부 포함 " +
              attachments.toLocaleString("ko-KR") +
              "건 · 누락 " +
              missing.toLocaleString("ko-KR") +
              "건",
          ),
        ).toBeVisible();
        const recorded = JSON.parse(readFileSync(join(dir, "recorded.json"), "utf8")) as string[];
        expect(recorded).toHaveLength(23);
        const columns = page.getByText("열별 셀 기록 행 수", { exact: false });
        await expect(columns).toHaveCount(2);
        await columns.nth(0).click();
        await columns.nth(1).click();
        const results = page.locator("details").filter({ has: panel }).getByRole("listitem");
        await expect(results).toHaveText(recorded);
        console.log(
          "SAIRO-EVIDENCE RETURN " +
            JSON.stringify({ customers, properties, volumes, attachments, missing }),
        );
      });
    }
  } finally {
    await context.close();
  }
});

test("자료 이전을 재처리해 마지막 실패 쪽이 사라져도 남은 실패를 검수한다", async ({ browser }) => {
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    const source = `retry-${RUN}`;
    const fixedName = `재처리검수${RUN}-26`;
    const lines = Array.from({ length: 28 }, (_, index) => {
      const email = index >= 1 && index <= 26 ? "형식오류" : "";
      return `${source}-${index},재처리검수${RUN}-${index},${email}`;
    });
    await page.goto("/import");
    await page.getByLabel("가져올 자료").selectOption("CUSTOMER");
    await page.locator("#import-file").setInputFiles({
      name: `${source}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(["고객번호,고객명,이메일", ...lines].join("\r\n"), "utf-8"),
    });
    const uploadResponse = responseFor(page, "POST", "/api/import-batches");
    await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
    const upload = await uploadResponse;
    expect(upload.status()).toBeLessThan(300);
    const { batchId } = (await upload.json()) as { batchId: number };
    const batchPath = `/api/import-batches/${batchId}`;
    await page.getByLabel("원본 시스템 이름").fill(source);
    await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();

    const errorsOnly = page.getByRole("checkbox", { name: "오류 행만 보기 (현재 페이지)" });
    const previewPages = page.getByRole("navigation", { name: "미리보기 행 페이지 이동" });
    await errorsOnly.check();
    await previewPages.getByRole("button", { name: "다음" }).click();
    await expect(previewPages.getByRole("button", { name: "2쪽" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(errorsOnly).toBeChecked();
    await expect(page.getByText("28행", { exact: true })).toBeVisible();
    await expect(page.getByText("29행", { exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "가져오기 실행" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();
    await expect(page.getByText(/전체 28건 중 성공 2건, 실패 26건/)).toBeVisible({
      timeout: 30_000,
    });
    await page
      .getByRole("navigation", { name: "줄별 결과 쪽 이동" })
      .getByRole("button", { name: "2쪽" })
      .click();
    const failed = page.getByRole("list", { name: "실패한 줄" }).getByRole("listitem").first();
    await expect(failed.getByText("파일 28행")).toBeVisible();
    await failed.getByLabel("이메일").fill(`${source}@example.com`);
    await failed.getByRole("button", { name: "고친 값 저장" }).click();
    await expect(failed.getByText("고침 저장됨")).toBeVisible();
    await page.getByRole("button", { name: "실패한 줄만 다시 처리" }).click();
    await expect(page.getByText(/전체 28건 중 성공 3건, 실패 25건/)).toBeVisible({
      timeout: 30_000,
    });
    const lastPage = page.getByRole("button", { name: "마지막 결과 쪽 보기" });
    const firstRemainingRow = page.getByText("파일 3행", { exact: true });
    await expect(lastPage.or(firstRemainingRow).first()).toBeVisible();
    if (await lastPage.isVisible()) await lastPage.click();
    await expect(firstRemainingRow).toBeVisible();
    await expect(page.getByText("파일 28행", { exact: true })).toHaveCount(0);

    const rows = await pageApi<{ totalElements: number; rows: unknown[] }>(
      page,
      "GET",
      `${batchPath}/rows?outcome=FAILED&page=1&size=25`,
    );
    expect(rows.status).toBe(200);
    expect(rows.body).toMatchObject({ totalElements: 25, rows: [] });
    const saved = await pageApi<{ items: { name: string }[] }>(
      page,
      "GET",
      `/api/customers?keyword=${encodeURIComponent(fixedName)}`,
    );
    expect(saved.body.items.filter((item) => item.name === fixedName)).toHaveLength(1);
    console.log("SAIRO-EVIDENCE import preview filter, failed-row correction and requery passed");
  } finally {
    await context.close();
  }
});

test("여정 33 다른 사무소 대표가 A의 상세 주소를 직접 열면 찾을 수 없고 목록·검색에도 없다", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  type Row = { customerId?: number; propertyId?: number; name?: string };
  type ListBody = { items: Row[]; totalElements?: number; hasNext?: boolean };
  const rowId = (list: string, row: Row) =>
    list === "/api/customers" ? row.customerId : row.propertyId;
  // 숫자 앞까지의 접두어는 항상 A 이름의 일부라, 숫자(전화번호 일치) 없이 A 자료와 일치하는 검색어가 된다.
  const nonDigitPrefix = (keyword: string) => keyword.match(/^\D+/)?.[0] ?? keyword;
  // 결과가 한 페이지에 모두 들어왔는지까지 확인해야 뒤쪽 페이지에 숨은 행 없이 판정할 수 있다.
  async function readAll(
    target: Page,
    list: string,
    path: "get" | "search" | "slice",
    keyword: string,
  ): Promise<Row[]> {
    const result =
      path === "get"
        ? await pageApi<ListBody>(
            target,
            "GET",
            `${list}?keyword=${encodeURIComponent(keyword)}&page=0&size=100`,
          )
        : await pageApi<ListBody>(target, "POST", `${list}/${path}`, {
            criteria: { keyword },
            page: 0,
            size: 100,
          });
    expect(result.status, `${list} ${path} ${keyword}`).toBe(200);
    const { items, totalElements, hasNext } = result.body;
    const more = totalElements === undefined ? hasNext : totalElements > items.length;
    expect(more, `${list} ${path} ${keyword} 결과가 한 페이지를 넘음`).toBe(false);
    return items;
  }
  let memberOfA = 0;
  let propertyVersion = 0;
  const owner = await loginAs(browser, world.a.owner.email);
  try {
    await owner.page.goto("/customers/new");
    await owner.page.getByLabel(/^이름/).fill(CUSTOMER_NAME);
    // 번호에 3을 넣어, B의 숫자 한 자리(3) 검색이 이 고객을 끌어오면 ID 단언에 바로 걸리게 한다.
    await owner.page.getByLabel("연락처", { exact: true }).fill("01077736666");
    await owner.page.getByLabel(/^담당자/).selectOption({ label: world.a.owner.name });
    await owner.page.getByLabel(/^수집 경로/).fill("전화 문의");
    await owner.page.getByLabel(/^처리 근거/).selectOption("CONSENT");
    await owner.page.getByLabel(/^수집 목적/).fill("매물 상담");
    await owner.page.getByLabel(/^보유 기한/).fill("2029-11-10");
    await owner.page.getByRole("button", { name: "등록", exact: true }).click();
    await expect(owner.page).toHaveURL(/\/customers\/\d+$/);
    ids.customer = Number(new URL(owner.page.url()).pathname.split("/").at(-1));

    await owner.page.goto("/coordinations/new");
    await pickVisitCustomer(owner.page, CUSTOMER_NAME);
    await pickVisitCandidate(owner.page, PROPERTY_NAME);
    await owner.page.getByRole("button", { name: "조율 만들기" }).click();
    await expect(owner.page).toHaveURL(/\/coordinations\/\d+$/);
    ids.coordination = Number(new URL(owner.page.url()).pathname.split("/").at(-1));

    // 대조군: B에서 쓸 같은 검색어(원래 이름과 숫자 앞 접두어)로 A 사무소는 모든 경로에서 자기 자료를 찾는다.
    const controls = [
      ["/api/customers", CUSTOMER_NAME, ids.customer],
      ["/api/properties", PROPERTY_NAME, ids.property],
    ] as const;
    for (const [list, keyword, id] of controls) {
      for (const query of new Set([keyword, nonDigitPrefix(keyword)])) {
        for (const path of ["get", "search", "slice"] as const) {
          const rows = await readAll(owner.page, list, path, query);
          const returned = rows.map((row) => rowId(list, row));
          const line = `J33 office A control ${list} ${path} ${query} -> ${rows.length} rows target=${id} found=${returned.includes(id)}`;
          console.log(`SAIRO-EVIDENCE ${line}`);
          test.info().annotations.push({ type: "J33 evidence", description: line });
          expect(
            rows.map((row) => rowId(list, row)),
            `A ${list} ${path} ${query}`,
          ).toContain(id);
        }
        for (const limit of [undefined, 10_000]) {
          const counted = await pageApi<{ totalElements: number }>(
            owner.page,
            "POST",
            `${list}/count`,
            limit === undefined
              ? { criteria: { keyword: query } }
              : { criteria: { keyword: query }, limit },
          );
          const line = `J33 office A control ${list}/count ${limit ?? "exact"} ${query} -> HTTP ${counted.status} totalElements=${counted.body.totalElements}`;
          console.log(`SAIRO-EVIDENCE ${line}`);
          test.info().annotations.push({ type: "J33 evidence", description: line });
          expect(counted.status).toBe(200);
          expect(counted.body.totalElements, `A ${list}/count ${query}`).toBeGreaterThan(0);
          // 상한 규칙: 1만 건 이하면 정확한 값(capped=false), 넘으면 적용된 상한(capped=true)이다.
          const capped = (counted.body as { capped?: boolean }).capped ?? false;
          expect(
            capped === false || counted.body.totalElements >= 10_000,
            `A ${list}/count capped`,
          ).toBe(true);
        }
      }
    }

    const members = await pageApi<{ items: { membershipId: number; email?: string }[] }>(
      owner.page,
      "GET",
      "/api/offices/current/memberships",
    );
    expect(members.status).toBe(200);
    memberOfA = members.body.items[0]?.membershipId ?? 0;
    expect(memberOfA).toBeGreaterThan(0);
    const ownProperty = await pageApi<{ version: number }>(
      owner.page,
      "GET",
      `/api/properties/${ids.property}`,
    );
    propertyVersion = ownProperty.body.version;
    expect(propertyVersion).toBeGreaterThan(0);

    // 계약 당사자 검색: 화면은 이름을 주소(query)에 넣지 않고 POST 본문으로 보내고, A는 자기 계약을 찾는다.
    // 대상 계약은 앞선 여정에서 취소(CANCELLED)로 바뀌므로 상태 조건이 없는 전체 탭에서 찾는다.
    await owner.page.goto("/contracts?tab=all");
    const contractSearch = owner.page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/api/contracts/search",
      { timeout: 30_000 },
    );
    await owner.page.getByRole("searchbox", { name: "당사자 이름" }).fill(CONTRACT_PARTY);
    await owner.page.getByRole("searchbox", { name: "당사자 이름" }).press("Enter");
    const searched = await contractSearch;
    expect(searched.status()).toBe(200);
    expect(new URL(searched.url()).search).toBe("");
    const searchBody = searched.request().postDataJSON() as {
      criteria: Record<string, unknown>;
    };
    expect(searchBody).toMatchObject({ criteria: { partyName: CONTRACT_PARTY } });
    expect(searchBody.criteria).not.toHaveProperty("contractStatus");
    const found = ((await searched.json()) as { items: { contractId: number }[] }).items.map(
      (item) => item.contractId,
    );
    const contractLine = `J33 office A control /api/contracts/search partyName -> ${found.length} rows target=${ids.contract} found=${found.includes(ids.contract)}`;
    console.log(`SAIRO-EVIDENCE ${contractLine}`);
    test.info().annotations.push({ type: "J33 evidence", description: contractLine });
    expect(found).toContain(ids.contract);
  } finally {
    await owner.context.close();
  }

  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    const targets: [string, string][] = [
      [`/properties/${ids.property}`, `/api/properties/${ids.property}`],
      [`/customers/${ids.customer}`, `/api/customers/${ids.customer}`],
      [`/contracts/${ids.contract}`, `/api/contracts/${ids.contract}`],
      [`/coordinations/${ids.coordination}`, `/api/visit-coordinations/${ids.coordination}`],
    ];
    for (const [screen, api] of targets) {
      const apiResponse = page.waitForResponse(
        (r) => new URL(r.url()).pathname === api && r.request().method() === "GET",
      );
      await page.goto(screen);
      const status = (await apiResponse).status();
      console.log(`J33 ${api} -> ${status}`);
      expect([403, 404], `${api} ${status}`).toContain(status);
      await expect(
        page.getByRole("heading", { name: /찾을 수 없습니다|접근 권한이 없습니다/ }).first(),
      ).toBeVisible();
      for (const secret of [PROPERTY_NAME, CUSTOMER_NAME, "여정매도인", "여정매수인"]) {
        await expect(page.getByText(secret)).toHaveCount(0);
      }
      const name = screen.split("/")[1];
      await captureEvidence(page, `j33-b-opens-a-${name}.png`);
    }
    // 주소를 알아도 다른 사무소의 사진을 고치거나 지우지 못하고 구성원 정보도 볼 수 없다.
    const photo = `/api/properties/${ids.property}/photos/${ids.photo}`;
    expect(ids.photo).toBeGreaterThan(0);
    for (const [method, path, body] of [
      ["PATCH", photo, { description: "다른 사무소" }],
      ["DELETE", photo, undefined],
      ["GET", `/api/memberships/${memberOfA}`, undefined],
    ] as const) {
      // 지금 맞는 버전을 보내도 거절돼야 버전이 아니라 소속 때문에 막힌 것이다.
      const refused = await pageApi(page, method, path, body, {
        "If-Match": String(propertyVersion),
      });
      expect([403, 404], `${method} ${path} ${refused.status}`).toContain(refused.status);
    }
    for (const path of ["/properties", "/customers", "/contracts", "/coordinations"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      for (const secret of [PROPERTY_NAME, CUSTOMER_NAME]) {
        await expect(page.getByText(secret)).toHaveCount(0);
      }
    }
    // 고객 검색어의 숫자는 전화번호 일치에도 쓰인다(숫자 한 자리면 그 숫자를 포함한 번호).
    // 그래서 A 자료 이름의 숫자를 뺀 검색어는 B에서 반드시 0건이어야 하고,
    // 원래 검색어로 나온 행은 A 자료가 아니라 B가 직접 열 수 있는 B 자기 자료여야 한다.
    const secretIds: Record<string, number | undefined> = {
      "/api/customers": ids.customer,
      "/api/properties": ids.property,
    };
    // A 사무소에서만 만든 이름. B도 같은 RUN으로 자기 자료(시험 29의 반입 고객)를 만들므로 RUN만으로는 가리지 않는다.
    const aOnlyNames = [PROPERTY_NAME, CUSTOMER_NAME];
    async function expectOnlyOwnRows(list: string, keyword: string, rows: Row[]) {
      // 통과·실패와 관계없이 증거를 먼저 남긴 뒤 단언한다. 이름·연락처는 남기지 않는다.
      const evidence: { id: number | undefined; detail: number }[] = [];
      for (const row of rows) {
        const id = rowId(list, row);
        const detail = await pageApi(page, "GET", `${list}/${id}`);
        evidence.push({ id, detail: detail.status });
      }
      const line = `J33 office B search ${list} ${keyword} -> ${rows.length} rows ${JSON.stringify(evidence)}`;
      console.log(`SAIRO-EVIDENCE ${line}`);
      test.info().annotations.push({ type: "J33 evidence", description: line });

      expect(
        evidence.map((item) => item.id),
        `${list} ${keyword} A 자료`,
      ).not.toContain(secretIds[list]);
      for (const row of rows) {
        for (const secret of aOnlyNames) {
          expect(row.name ?? "", `${list} ${keyword} A 이름`).not.toContain(secret);
        }
      }
      for (const item of evidence) {
        expect(item.detail, `${list}/${item.id} B 자기 자료`).toBe(200);
      }
    }
    for (const keyword of [PROPERTY_NAME, CUSTOMER_NAME]) {
      const prefix = nonDigitPrefix(keyword);
      for (const list of ["/api/properties", "/api/customers"]) {
        for (const path of ["get", "search", "slice"] as const) {
          // 숫자가 없어 전화번호 일치가 생기지 않는 A 이름 접두어는 B에서 반드시 0건이다.
          const prefixRows = await readAll(page, list, path, prefix);
          const prefixLine = `J33 office B prefix ${list} ${path} ${prefix} -> ${prefixRows.length} rows`;
          console.log(`SAIRO-EVIDENCE ${prefixLine}`);
          test.info().annotations.push({ type: "J33 evidence", description: prefixLine });
          expect(prefixRows, `${list} ${path} ${prefix}`).toHaveLength(0);
          if (list === "/api/properties") {
            // 매물 검색에는 전화번호 일치가 없으므로 원래 이름도 0건이어야 한다.
            expect(
              await readAll(page, list, path, keyword),
              `${list} ${path} ${keyword}`,
            ).toHaveLength(0);
            continue;
          }
          // 고객 검색어의 숫자는 전화번호 일치에도 쓰인다. 실행마다 바뀌는 접미사와 무관하게
          // 숫자 한 자리 검색어를 항상 재현하고, 나온 행이 모두 B 자기 자료인지 확인한다.
          for (const probe of new Set([keyword, `${prefix}3`])) {
            await expectOnlyOwnRows(
              list,
              `${path} ${probe}`,
              await readAll(page, list, path, probe),
            );
          }
        }
        for (const limit of [undefined, 10_000]) {
          const counted = await pageApi<{ totalElements: number; capped: boolean }>(
            page,
            "POST",
            `${list}/count`,
            limit === undefined
              ? { criteria: { keyword: prefix } }
              : { criteria: { keyword: prefix }, limit },
          );
          const countLine = `J33 office B prefix ${list}/count ${limit ?? "exact"} ${prefix} -> HTTP ${counted.status} totalElements=${counted.body.totalElements} capped=${counted.body.capped}`;
          console.log(`SAIRO-EVIDENCE ${countLine}`);
          test.info().annotations.push({ type: "J33 evidence", description: countLine });
          expect(counted.status, `${list}/count ${limit ?? "exact"}`).toBe(200);
          expectCountBody(counted.body, 0, false);
        }
      }
    }
    const contracts = await pageApi<{ items: { contractId: number }[] }>(
      page,
      "GET",
      "/api/contracts",
    );
    expect(contracts.body.items.some((c) => c.contractId === ids.contract)).toBe(false);
    // 본문 검색도 같은 사무소 범위다. A 계약의 당사자 이름으로 찾아도 A 계약은 나오지 않고, 나온 계약은 B가 열 수 있다.
    for (const criteria of [{}, { partyName: CONTRACT_PARTY }]) {
      const searched = await pageApi<{ items: { contractId: number }[]; totalElements: number }>(
        page,
        "POST",
        "/api/contracts/search",
        { criteria, page: 0, size: 100 },
      );
      expect(searched.status).toBe(200);
      expect(searched.body.totalElements).toBeLessThanOrEqual(searched.body.items.length);
      const rows = [];
      for (const item of searched.body.items) {
        const detail = await pageApi(page, "GET", `/api/contracts/${item.contractId}`);
        rows.push({ id: item.contractId, detail: detail.status });
      }
      const line = `J33 office B /api/contracts/search ${"partyName" in criteria ? "partyName" : "all"} -> ${rows.length} rows ${JSON.stringify(rows)}`;
      console.log(`SAIRO-EVIDENCE ${line}`);
      test.info().annotations.push({ type: "J33 evidence", description: line });
      expect(rows.map((row) => row.id)).not.toContain(ids.contract);
      expect(rows.every((row) => row.detail === 200)).toBe(true);
    }
    console.log(`J33 ids=${JSON.stringify(ids)}`);
  } finally {
    await context.close();
  }

  const again = await loginAs(browser, world.a.owner.email);
  try {
    const kept = await pageApi<{ photos?: { photoId: number }[] }>(
      again.page,
      "GET",
      `/api/properties/${ids.property}`,
    );
    expect(kept.status).toBe(200);
    expect(JSON.stringify(kept.body)).toContain(`"photoId":${ids.photo}`);
    console.log("SAIRO-EVIDENCE J33 office B could not change A photo or read A member");
  } finally {
    await again.context.close();
  }
});

test("같은 사무소 고객을 병합하고 남은 고객에서 이전 상담을 확인한다", async ({ browser }) => {
  const { context, page } = await loginAs(browser, world.a.owner.email);
  const name = `병합 여정 고객 ${RUN}`;
  const consultation = `병합 전 고객의 후속 상담 ${RUN}`;

  async function registerCustomer(phone: string) {
    await page.goto("/customers/new");
    await page.getByLabel(/^이름/).fill(name);
    await page.getByLabel("연락처", { exact: true }).fill(phone);
    await page.getByLabel(/^담당자/).selectOption({ label: world.a.owner.name });
    await page.getByLabel(/^수집 경로/).fill("전화 문의");
    await page.getByLabel(/^처리 근거/).selectOption("CONSENT");
    await page.getByLabel(/^수집 목적/).fill("매물 상담");
    await page.getByLabel(/^보유 기한/).fill(seoulParts(30 * 86_400_000).date);
    const created = responseFor(page, "POST", "/api/customers");
    await page.getByRole("button", { name: "등록", exact: true }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    const { customerId } = (await response.json()) as { customerId: number };
    await expect(page).toHaveURL(new RegExp(`/customers/${customerId}$`));
    return customerId;
  }

  try {
    const primary = await registerCustomer("01077001171");
    const secondary = await registerCustomer("01077001172");
    const { date, time } = seoulParts(-60_000);
    const recorded = await pageApi(page, "POST", `/api/customers/${secondary}/consultations`, {
      occurredAt: `${date}T${time}:00+09:00`,
      content: consultation,
      consultationType: "FOLLOWUP",
    });
    expect(recorded.status).toBe(201);

    await page.goto(`/customers/merge?primary=${primary}&merged=${secondary}`);
    await expect(page.getByRole("heading", { name: "고객 병합" })).toBeVisible();
    const merge = page.getByRole("button", { name: "고객 A로 병합하기" });
    await expect(merge).toBeDisabled();
    await page.getByRole("radio", { name: "연락처 고객 A 값 선택" }).click();
    await page.getByLabel(/충돌 정리 메모/).fill("격리 시험 자료의 동일 고객임을 확인했습니다.");
    await page.getByRole("checkbox", { name: /되돌릴 수 없다는 점을 확인했습니다/ }).click();
    const merged = responseFor(page, "POST", "/api/customers/merge");
    await merge.click();
    const mergeResponse = await merged;
    expect(mergeResponse.status()).toBe(200);
    expect(await mergeResponse.json()).toMatchObject({
      primaryCustomerId: primary,
      mergedCustomerId: secondary,
    });
    await expect(page).toHaveURL(new RegExp(`/customers/${primary}$`));
    await page.getByRole("tab", { name: "상담 이력" }).click();
    await expect(page.getByText(consultation, { exact: true })).toBeVisible();

    await page.goto(`/customers/${secondary}`);
    const retainedCustomer = page.getByRole("link", { name: "남은 고객으로 이동" });
    await expect(retainedCustomer).toHaveAttribute("href", `/customers/${primary}`);
    await retainedCustomer.click();
    await expect(page).toHaveURL(new RegExp(`/customers/${primary}$`));
  } finally {
    await context.close();
  }
});
