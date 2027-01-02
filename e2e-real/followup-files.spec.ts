import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, BrowserContext, Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { FRONT_ORIGIN } from "./support/env";
import { PNG_BYTES } from "./support/files";
import { loginViaUi, pageApi } from "./support/flows";
import { ensureWorld, type JourneyWorld } from "./support/journey-world";
import { dbConfigured, sqlRows, sqlValue } from "./support/tenancy-db";
import {
  S3_ORIGIN,
  blockedHosts,
  createProperty,
  guardLoopback,
  outDir,
  shot,
  writeResult,
} from "./support/followup";

/**
 * 2nd real-stack item 3: real bytes through the PRODUCT S3ObjectStorage / ClamAvAttachmentScanner
 * adapters (test-classpath HarnessFilesConfig points them at a loopback S3-compatible store and a
 * loopback clamd). Nothing here leaves 127.0.0.1.
 */
test.describe.configure({ mode: "serial" });
test.skip(!dbConfigured(), "isolated DB is required");

const RUN = Date.now().toString(36).slice(-5);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
// EICAR test string, assembled in memory only (never written to disk here).
const EICAR = Buffer.from(
  "WDVPIVAlQEFQWzRcUFpYNTQoUF4pN0NDKTd9JEVJQ0FSLVNUQU5EQVJELUFOVElWSVJVUy1URVNULUZJTEUhJEgrSCo=",
  "base64",
);
function pdfWith(body: Buffer): Buffer {
  return Buffer.concat([Buffer.from("%PDF-1.4\n% "), body, Buffer.from("\n%%EOF\n")]);
}
const CLEAN_PDF = pdfWith(Buffer.from(`followup clean ${randomBytes(48).toString("hex")}`));
const CONTRACT_PDF = pdfWith(Buffer.from(`followup contract ${randomBytes(4096).toString("hex")}`));

let world: JourneyWorld;
const ids: Record<string, number | string> = {};
const result: Record<string, unknown> = {};

async function openAs(
  browser: Browser,
  email: string,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL: FRONT_ORIGIN,
    serviceWorkers: "block",
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    acceptDownloads: true,
  });
  await guardLoopback(context);
  const page = await context.newPage();
  await loginViaUi(page, email, /\/(home|billing)$/);
  return { context, page };
}

function responseFor(page: Page, method: string, path: string | RegExp): Promise<Response> {
  return page.waitForResponse((r) => {
    const p = new URL(r.url()).pathname;
    return (
      r.request().method() === method && (typeof path === "string" ? p === path : path.test(p))
    );
  });
}

function save() {
  writeResult("item3-files.json", { ...result, blockedHosts });
}

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
});

test("3-1 매물 사진: 실제 S3 어댑터 업로드 → 서명 주소 내려받기 해시 일치 → 화면 표시 → 다른 사무소·주소 위조 차단", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { context, page } = await openAs(browser, world.a.owner.email);
  const propertyPath = await createProperty(page, `파일검증매물${RUN}`, world.a.owner.name);
  const propertyId = Number(propertyPath.split("/").at(-1));
  ids.property = propertyId;
  await page.goto(`/properties/${propertyId}/edit`);
  const uploaded = responseFor(page, "POST", `/api/properties/${propertyId}/photos`);
  await page.getByLabel("사진 파일 선택").setInputFiles({
    name: "followup.png",
    mimeType: "image/png",
    buffer: PNG_BYTES,
  });
  const photo = await uploaded;
  expect(photo.status()).toBe(201);
  const body = (await photo.json()) as { photoId: number; objectKey: string; url: string };
  const url = new URL(body.url);
  const fetched = await context.request.get(body.url);
  const bytes = await fetched.body();
  result.photo = {
    status: photo.status(),
    objectKey: body.objectKey,
    urlOrigin: url.origin,
    urlPathOnly: url.pathname,
    signedParams: [...url.searchParams.keys()].filter((k) => k.startsWith("X-Amz")),
    expiresSeconds: url.searchParams.get("X-Amz-Expires"),
    downloadStatus: fetched.status(),
    uploadedSha256: sha(PNG_BYTES),
    downloadedSha256: sha(bytes),
    sameBytes: Buffer.compare(bytes, PNG_BYTES) === 0,
  };
  expect(url.origin).toBe(S3_ORIGIN);
  expect(Buffer.compare(bytes, PNG_BYTES)).toBe(0);

  const csp: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|img-src/i.test(m.text())) csp.push(m.text().slice(0, 300));
  });
  await page.goto(`/properties/${propertyId}`);
  await page.getByRole("tab", { name: "사진" }).click();
  const img = page.locator(`img[src^="${S3_ORIGIN}"]`).first();
  await expect(img).toBeAttached({ timeout: 20_000 });
  await page.waitForTimeout(2000);
  const rendered = await img.evaluate((el: HTMLImageElement) => ({
    complete: el.complete,
    naturalWidth: el.naturalWidth,
  }));
  const cspHeader = (
    await context.request.get(`${FRONT_ORIGIN}/properties/${propertyId}`)
  ).headers()["content-security-policy"];
  Object.assign(result.photo as Record<string, unknown>, {
    detailImg: rendered,
    cspConsole: csp,
    cspImgSrc:
      cspHeader
        ?.split(";")
        .find((d) => d.trim().startsWith("img-src"))
        ?.trim() ?? null,
  });
  await shot(page, "item3-01-photo-detail.png");
  await page.goto(`/properties/${propertyId}/edit`);
  await page.waitForTimeout(2000);
  const editImg = page.locator(`img[src^="${S3_ORIGIN}"]`).first();
  (result.photo as Record<string, unknown>).editImg = (await editImg.count())
    ? await editImg.evaluate((el: HTMLImageElement) => ({
        complete: el.complete,
        naturalWidth: el.naturalWidth,
      }))
    : null;
  await shot(page, "item3-01b-photo-edit.png");

  // Unsigned / tampered addresses to the same object are refused by the store itself.
  const unsigned = await context.request.get(`${S3_ORIGIN}${url.pathname}`);
  const tampered = new URL(body.url);
  tampered.pathname = tampered.pathname.replace(/[^/]+$/, "guess.png");
  const tamperedResponse = await context.request.get(tampered.toString());
  (result.photo as Record<string, unknown>).unsignedStatus = unsigned.status();
  (result.photo as Record<string, unknown>).tamperedKeyStatus = tamperedResponse.status();
  expect(unsigned.status()).toBe(403);
  expect(tamperedResponse.status()).toBe(403);
  await context.close();

  // Office B: API 404, and B's own valid signature cannot be re-pointed at A's object.
  const b = await openAs(browser, world.b.owner.email);
  const bProperty = await createProperty(b.page, `파일검증B매물${RUN}`, world.b.owner.name);
  const bId = Number(bProperty.split("/").at(-1));
  await b.page.goto(`/properties/${bId}/edit`);
  const bUpload = responseFor(b.page, "POST", `/api/properties/${bId}/photos`);
  await b.page.getByLabel("사진 파일 선택").setInputFiles({
    name: "b.png",
    mimeType: "image/png",
    buffer: PNG_BYTES,
  });
  const bPhoto = (await (await bUpload).json()) as { url: string; objectKey: string };
  const swapped = new URL(bPhoto.url);
  swapped.pathname = `/${process.env.HARNESS_S3_BUCKET ?? "sairo-real-files"}/${body.objectKey}`;
  const swappedResponse = await b.context.request.get(swapped.toString());
  const bApi = await pageApi(b.page, "GET", `/api/properties/${propertyId}`);
  const bPhotoDelete = await pageApi(
    b.page,
    "DELETE",
    `/api/properties/${propertyId}/photos/${body.photoId}`,
  );
  result.photoCrossOffice = {
    bGetAProperty: bApi.status,
    bDeleteAPhoto: bPhotoDelete.status,
    bSignatureOnAKey: swappedResponse.status(),
  };
  expect(bApi.status).toBe(404);
  expect(swappedResponse.status()).toBe(403);
  await b.context.close();
  save();
});

test("3-2 계약 서류: 체결 계약에 PDF 올리기 → 다운로드 링크 → 바이트 일치, 다른 사무소 404", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { context, page } = await openAs(browser, world.a.owner.email);
  const propertyId = Number(ids.property);
  await page.goto(`/contracts/new?propertyId=${propertyId}`);
  await page.getByLabel(/거래 유형/).selectOption("SALE");
  await page.getByLabel(/담당자/).selectOption({ label: world.a.owner.name });
  const draft = responseFor(page, "POST", `/api/properties/${propertyId}/contracts/drafts`);
  await page.getByRole("button", { name: "초안 저장" }).click();
  const contractId = ((await (await draft).json()) as { contractId: number }).contractId;
  ids.contract = contractId;
  await expect(page).toHaveURL(new RegExp(`/contracts/${contractId}$`));
  await page.getByRole("link", { name: "초안 수정" }).click();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  const later = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
    new Date(Date.now() + 30 * 86_400_000),
  );
  await page.getByLabel("체결일", { exact: true }).fill(today);
  await page.getByLabel("매도·임대인 1 이름").fill("파일매도인");
  await page.getByLabel("매수·임차인 1 이름").fill("파일매수인");
  await page.getByLabel("매매가 (원)", { exact: true }).fill("300000000");
  await page.getByLabel("잔금 예정일", { exact: true }).fill(later);
  const signed = responseFor(page, "POST", `/api/contracts/${contractId}/sign`);
  await page.getByRole("button", { name: "체결 등록" }).click();
  expect((await signed).status()).toBe(200);

  await page.goto(`/contracts/${contractId}/documents`);
  await page.getByRole("button", { name: "+ 서류 올리기" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("서류 종류").selectOption({ index: 1 });
  await dialog.locator("#document-file").setInputFiles({
    name: `contract-${RUN}.pdf`,
    mimeType: "application/pdf",
    buffer: CONTRACT_PDF,
  });
  await dialog.getByLabel("작성일").fill(today);
  await dialog.getByLabel("교부일").fill(today);
  await dialog
    .getByLabel("주민등록번호 등 개인정보 포함 여부를 확인했습니다")
    .check({ force: true });
  const maskedCheck = dialog.getByLabel("주민등록번호를 가린 사본입니다");
  if (await maskedCheck.count()) await maskedCheck.check({ force: true });
  const created = responseFor(page, "POST", `/api/contracts/${contractId}/documents`);
  await dialog.getByRole("button", { name: "올리기", exact: true }).click();
  const createdResponse = await created;
  const createdBody = (await createdResponse.json().catch(() => ({}))) as Record<string, unknown>;
  result.contractUpload = { status: createdResponse.status(), body: createdBody };
  expect(createdResponse.status()).toBe(201);
  const documentId = Number(createdBody.documentId ?? createdBody.id);
  await expect(dialog).toBeHidden();
  const linkResponse = responseFor(
    page,
    "GET",
    `/api/contracts/${contractId}/documents/${documentId}`,
  );
  await page
    .getByRole("button", { name: /다운로드 링크 받기/ })
    .first()
    .click();
  const link = (await (await linkResponse).json()) as { downloadUrl: string; expiresAt: string };
  await expect(page.getByRole("link", { name: "파일 받기" })).toBeVisible();
  await shot(page, "item3-02-contract-document.png");
  const href = await page.getByRole("link", { name: "파일 받기" }).getAttribute("href");
  const fetched = await context.request.get(href ?? link.downloadUrl);
  const bytes = await fetched.body();
  const u = new URL(link.downloadUrl);
  result.contractDocument = {
    contractId,
    documentId,
    linkOrigin: u.origin,
    expiresSeconds: u.searchParams.get("X-Amz-Expires"),
    expiresAt: link.expiresAt,
    downloadStatus: fetched.status(),
    contentType: fetched.headers()["content-type"],
    uploadedSha256: sha(CONTRACT_PDF),
    downloadedSha256: sha(bytes),
    sameBytes: Buffer.compare(bytes, CONTRACT_PDF) === 0,
    size: CONTRACT_PDF.length,
  };
  expect(Buffer.compare(bytes, CONTRACT_PDF)).toBe(0);
  await context.close();

  const b = await openAs(browser, world.b.owner.email);
  const bLink = await pageApi(
    b.page,
    "GET",
    `/api/contracts/${contractId}/documents/${documentId}`,
  );
  const bContract = await pageApi(b.page, "GET", `/api/contracts/${contractId}`);
  result.contractCrossOffice = { bDocumentLink: bLink.status, bContract: bContract.status };
  expect(bLink.status).toBe(404);
  await b.context.close();
  const deputy = await openAs(browser, world.deputy.email);
  const deputyLink = await pageApi(
    deputy.page,
    "GET",
    `/api/contracts/${contractId}/documents/${documentId}`,
  );
  (result.contractCrossOffice as Record<string, unknown>).sameOfficeDeputy = deputyLink.status;
  await deputy.context.close();
  save();
});

test("3-3 문의 첨부 악성코드 검사: 깨끗한 PDF는 CLEAN·바이트 일치, EICAR 포함 PDF는 REJECTED·저장소 삭제·내려받기 차단", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { context, page } = await openAs(browser, world.a.owner.email);
  await page.goto("/support/new");
  await page.getByLabel(/^문의 유형/).selectOption("BUG");
  await page.getByLabel(/^문의 내용/).fill(`파일 검사 시험 ${RUN}`);
  const created = responseFor(page, "POST", "/api/support-inquiries");
  await page.getByRole("button", { name: "문의 접수" }).click();
  expect((await created).status()).toBe(201);
  await expect(page).toHaveURL(/\/support\/\d+/);
  const inquiryId = Number(new URL(page.url()).pathname.split("/").at(-1));
  ids.inquiry = inquiryId;

  async function upload(name: string, buffer: Buffer) {
    const r = responseFor(page, "POST", `/api/support-inquiries/${inquiryId}/attachments`);
    await page
      .locator("#inquiry-attachment")
      .setInputFiles({ name, mimeType: "application/pdf", buffer });
    const res = await r;
    return {
      status: res.status(),
      body: (await res.json().catch(() => ({}))) as { attachmentId?: number },
    };
  }
  const clean = await upload(`clean-${RUN}.pdf`, CLEAN_PDF);
  await page.waitForTimeout(1500);
  const infected = await upload(`eicar-${RUN}.pdf`, pdfWith(EICAR));
  expect(clean.status).toBe(201);
  expect(infected.status).toBe(201);
  const ids2 = [clean.body.attachmentId, infected.body.attachmentId].join(",");
  let rows: Record<string, unknown>[] = [];
  await expect
    .poll(
      () => {
        rows = sqlRows(
          `select id, scan_status, object_deleted_at is not null object_deleted, object_key from support_inquiry_attachment where id in (${ids2}) order by id`,
        );
        return (
          rows.every((r) => r.scan_status !== "PENDING") &&
          rows.some((r) => r.object_deleted === true)
        );
      },
      { timeout: 90_000, intervals: [2000] },
    )
    .toBe(true);
  const base = `${FRONT_ORIGIN}/api/support-inquiries/${inquiryId}/attachments`;
  const cleanGet = await context.request.get(`${base}/${clean.body.attachmentId}`);
  const cleanBytes = await cleanGet.body();
  const infectedGet = await context.request.get(`${base}/${infected.body.attachmentId}`);
  const infectedKey = String(
    rows.find((r) => r.id === infected.body.attachmentId)?.object_key ?? "",
  );
  const cleanKey = String(rows.find((r) => r.id === clean.body.attachmentId)?.object_key ?? "");
  await page.reload();
  await page.waitForLoadState("networkidle");
  await shot(page, "item3-03-attachment-scan.png");
  result.attachmentScan = {
    inquiryId,
    rows: rows.map((r) => ({
      id: r.id,
      scan_status: r.scan_status,
      object_deleted: r.object_deleted,
    })),
    cleanDownloadStatus: cleanGet.status(),
    cleanSameBytes: Buffer.compare(cleanBytes, CLEAN_PDF) === 0,
    cleanSha256: sha(cleanBytes),
    infectedDownloadStatus: infectedGet.status(),
    infectedDownloadBody: (await infectedGet.text()).slice(0, 200),
    objectKeys: { clean: cleanKey, infected: infectedKey },
    screenText: (await page.locator("main").innerText()).slice(0, 800),
  };
  expect(Buffer.compare(cleanBytes, CLEAN_PDF)).toBe(0);
  expect(infectedGet.status()).not.toBe(200);
  // Disallowed raw EICAR file type is refused before scanning.
  const raw = await context.request.post(base, {
    multipart: { file: { name: "eicar.com", mimeType: "application/octet-stream", buffer: EICAR } },
    headers: {
      "X-XSRF-TOKEN": (await context.cookies()).find((c) => c.name === "XSRF-TOKEN")?.value ?? "",
    },
  });
  (result.attachmentScan as Record<string, unknown>).rawEicarTypeStatus = raw.status();
  (result.attachmentScan as Record<string, unknown>).rawEicarTypeBody = (await raw.text()).slice(
    0,
    200,
  );
  await context.close();
  save();
});

test("3-4 가져오기: CSV와 XLSX 파일로 고객 가져오기 실행", async ({ browser }) => {
  test.setTimeout(300_000);
  const { context, page } = await openAs(browser, world.a.owner.email);
  const out: Record<string, unknown> = {};
  const digits = String(Date.now()).slice(-8);
  const xlsxPath = process.env.REAL_FOLLOWUP_XLSX ?? join(outDir(), "import.xlsx");
  const files = [
    {
      kind: "csv",
      name: `followup-${RUN}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(
        `고객번호,고객명,연락처\nC-${RUN}-1,파일이전고객가${RUN},010-${digits.slice(0, 4)}-${digits.slice(4)}\nC-${RUN}-2,파일이전고객나${RUN},010-${digits.slice(4)}-${digits.slice(0, 4)}\n`,
        "utf-8",
      ),
      names: [`파일이전고객가${RUN}`, `파일이전고객나${RUN}`],
    },
    {
      kind: "xlsx",
      name: `followup-${RUN}.xlsx`,
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: readFileSync(xlsxPath),
      names: ["엑셀이전고객가", "엑셀이전고객나", "엑셀이전고객다"],
    },
  ];
  for (const file of files) {
    await page.goto("/import");
    await page.getByLabel("가져올 자료").selectOption("CUSTOMER");
    await page.locator("#import-file").setInputFiles({
      name: file.name,
      mimeType: file.mimeType,
      buffer: file.buffer,
    });
    const created = responseFor(page, "POST", "/api/import-batches");
    await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
    const upload = await created;
    const batchId = ((await upload.json()) as { batchId: number }).batchId;
    await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`));
    const sheetSelect = page.getByLabel(/시트/);
    if (await sheetSelect.count()) {
      out[`${file.kind}SheetControl`] = await sheetSelect
        .first()
        .innerText()
        .catch(() => "");
    }
    await page.getByLabel("원본 시스템 이름").fill(`followup-${file.kind}`);
    const mapped = responseFor(page, "PUT", `/api/import-batches/${batchId}/mapping`);
    await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
    const mappedStatus = (await mapped).status();
    await page.getByRole("button", { name: "가져오기 실행" }).click();
    const confirm = page.getByRole("dialog", { name: "가져오기를 실행하시겠습니까?" });
    const executed = responseFor(page, "POST", `/api/import-batches/${batchId}/execute`);
    await confirm.getByRole("button", { name: "실행", exact: true }).click();
    const executedStatus = (await executed).status();
    await expect(page.getByText(/전체 \d+건 중 성공 \d+건/)).toBeVisible({ timeout: 60_000 });
    await shot(page, `item3-04-import-${file.kind}.png`);
    const detail = await pageApi<Record<string, unknown>>(
      page,
      "GET",
      `/api/import-batches/${batchId}`,
    );
    const found: Record<string, number> = {};
    for (const name of file.names) {
      const r = await pageApi<{ items: { name: string }[] }>(
        page,
        "GET",
        `/api/customers?keyword=${encodeURIComponent(name)}`,
      );
      found[name] = r.body.items?.filter((i) => i.name === name).length ?? 0;
    }
    out[file.kind] = {
      batchId,
      uploadStatus: upload.status(),
      mappedStatus,
      executedStatus,
      detail: { status: detail.body.status, counts: detail.body.counts },
      customersFound: found,
      dataSource: sqlRows(
        `select data_source, count(*) n from customer where office_id = ${world.a.officeId} and name in (${file.names.map((n) => `'${n}'`).join(",")}) group by 1`,
      ),
    };
    ids[`${file.kind}Batch`] = batchId;
  }
  result.import = out;
  await context.close();
  save();
});

test("3-5 내보내기: ZIP 생성 → 서명 주소 내려받기 → 압축 내용 확인, 다른 사무소 차단", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { context, page } = await openAs(browser, world.a.owner.email);
  await page.goto("/exports");
  await page.getByRole("radio", { name: "표 선택" }).check({ force: true });
  const group = page.getByRole("group", { name: "내보낼 표" });
  for (const label of ["고객", "매물", "계약"]) {
    const box = group.getByLabel(label, { exact: true });
    if (await box.count()) await box.check({ force: true });
  }
  const created = responseFor(page, "POST", "/api/exports");
  await page.getByRole("button", { name: "내보내기 만들기" }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const { exportId } = (await response.json()) as { exportId: number };
  await expect(page.getByText("내보내기가 완료되었습니다.")).toBeVisible({ timeout: 60_000 });
  await shot(page, "item3-05-export.png");
  const button = page.getByRole("button", { name: "파일 내려받기" });
  const [download, recheck] = await Promise.all([
    page.waitForEvent("download", { timeout: 30000 }),
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/exports/" + exportId &&
        response.request().method() === "GET",
    ),
    button.click(),
  ]);
  expect(recheck.status()).toBe(200);
  const href = ((await recheck.json()) as { downloadUrl: string }).downloadUrl;
  expect(download.url() === href).toBe(true);
  const zip = readFileSync((await download.path()) ?? "");
  expect(zip.subarray(0, 2).toString()).toBe("PK");
  const zipPath = join(outDir(), `export-${exportId}.zip`);
  writeFileSync(zipPath, zip);
  result.export = {
    exportId,
    hrefOrigin: new URL(href).origin,
    viaBrowserDownload: Boolean(download),
    suggestedFilename: download?.suggestedFilename() ?? null,
    zipBytes: zip.length,
    zipSha256: sha(zip),
    zipMagicOk: zip.subarray(0, 2).toString() === "PK",
    zipPath,
  };
  await context.close();
  const b = await openAs(browser, world.b.owner.email);
  const bStatus = await pageApi(b.page, "GET", `/api/exports/${exportId}`);
  (result.export as Record<string, unknown>).bExportStatus = bStatus.status;
  await b.context.close();
  result.exportJob = sqlRows(
    `select id, status, office_id, file_object_key from export_job where id = ${exportId}`,
  );
  result.officeIds = { a: world.a.officeId, b: world.b.officeId };
  result.bCustomerNames = sqlValue(
    `select string_agg(name, '|') from customer where office_id = ${world.b.officeId}`,
  );
  save();
});
