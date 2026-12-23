export const SCAN_MAX_FILE_BYTES = 80 * 1024 * 1024;
export const SCAN_MAX_BATCH_BYTES = 500 * 1024 * 1024;
export const SCAN_MAX_FILES = 100;

export type ScanState = "QUEUED" | "CHECKING" | "READY" | "REVIEW_REQUIRED" | "UNREADABLE";

export type ScanItem = {
  id: string;
  file: File;
  name: string;
  displayName: string;
  size: number;
  state: ScanState;
  pages: number | null;
  digest: string | null;
  issues: string[];
  width?: number;
  height?: number;
};

export type OcrPage = {
  name: string;
  document_digest: string;
  number: number;
  state: string;
  flags: string[];
  text: string;
  engine: string | null;
};

export type ScanRegion = {
  imageWidth: number;
  imageHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type OcrRegionReview = { text: string; region: ScanRegion };

export function hasMatchingOcrScale(region: ScanRegion, width: number, height: number): boolean {
  // The local OCR tool orients images and makes a 2400px thumbnail without cropping.
  const scale = 2400 / Math.max(width, height);
  if (scale >= 1) return width === region.imageWidth && height === region.imageHeight;
  return (
    Math.abs(width * scale - region.imageWidth) < 1 &&
    Math.abs(height * scale - region.imageHeight) < 1
  );
}

export type ReviewedProperty = {
  name: string;
  address: string;
  addressDetail: string;
};

export type ReviewedCustomer = {
  name: string;
  customerNumber: string;
  phone: string;
  email: string;
};

export class ScanReviewError extends Error {
  constructor(readonly displayMessage: string) {
    super(displayMessage);
  }
}

function reviewedCsvRow(values: readonly string[]): string {
  if (values.some((value) => /[\x00-\x1f\x7f]/.test(value) || /^[=+@-]/.test(value))) {
    throw new ScanReviewError(
      "제어 문자 또는 수식으로 해석될 수 있는 첫 글자는 사용할 수 없습니다.",
    );
  }
  return values.map((value) => `"${value.replaceAll('"', '""')}"`).join(",");
}

/** 검수자가 확정한 세 필드만 기존 표 가져오기 계약으로 보낸다. 원본과 OCR 본문은 포함하지 않는다. */
export function reviewedPropertyRow(input: ReviewedProperty): string {
  const name = input.name.trim();
  const address = input.address.trim();
  const addressDetail = input.addressDetail.trim();
  if (!name || !address) throw new ScanReviewError("매물명과 기본주소를 모두 확인해 주세요.");
  if (name.length > 100 || address.length > 255 || addressDetail.length > 255) {
    throw new ScanReviewError("매물명은 100자, 주소와 상세주소는 각각 255자 이하로 입력해 주세요.");
  }
  return reviewedCsvRow([name, address, addressDetail]);
}

export function reviewedCustomerRow(input: ReviewedCustomer): string {
  const name = input.name.trim();
  const customerNumber = input.customerNumber.trim();
  const phone = input.phone.trim();
  const email = input.email.trim();
  if (!name) throw new ScanReviewError("원본에서 고객명을 확인해 주세요.");
  if (customerNumber.length > 200 || name.length > 100 || phone.length > 30 || email.length > 254) {
    throw new ScanReviewError(
      "고객번호 200자, 고객명 100자, 연락처 30자, 이메일 254자 이내로 입력해 주세요.",
    );
  }
  return reviewedCsvRow([customerNumber, name, phone, email]);
}

function reviewedBatchCsv(headers: string, records: readonly string[]): string {
  if (!records.length) throw new ScanReviewError("원본과 대조를 마친 행을 추가해 주세요.");
  if (new Set(records).size !== records.length) {
    throw new ScanReviewError("이 묶음에 같은 값의 행이 있습니다. 한 행만 남겨 주세요.");
  }
  return `\uFEFF${headers}\r\n${records.join("\r\n")}\r\n`;
}

export function reviewedPropertyBatchCsv(rows: readonly ReviewedProperty[]): string {
  return reviewedBatchCsv("매물명,주소,상세주소", rows.map(reviewedPropertyRow));
}

export function reviewedCustomerBatchCsv(rows: readonly ReviewedCustomer[]): string {
  return reviewedBatchCsv("고객번호,고객명,연락처,이메일", rows.map(reviewedCustomerRow));
}

const SCAN_EXTENSIONS = /\.(pdf|png|jpe?g|webp)$/i;

export function isSupportedScanFile(file: File): boolean {
  return SCAN_EXTENSIONS.test(file.name);
}

export function validateScanFiles(files: File[]): string | null {
  if (files.length === 0) return "PDF 또는 이미지 파일을 선택해 주세요.";
  if (files.length > SCAN_MAX_FILES)
    return "한 번에 100개 파일까지 선택할 수 있습니다. 장부를 나누어 진행해 주세요.";
  if (files.some((file) => !SCAN_EXTENSIONS.test(file.name)))
    return "PDF, PNG, JPG, WEBP 파일만 이 로컬 준비 화면에서 확인할 수 있습니다.";
  if (files.some((file) => file.size === 0 || file.size > SCAN_MAX_FILE_BYTES))
    return "빈 파일 또는 80MiB를 넘는 파일이 있습니다. 스캔 묶음을 나누어 주세요.";
  if (files.reduce((sum, file) => sum + file.size, 0) > SCAN_MAX_BATCH_BYTES)
    return "한 묶음은 500MiB 이하로 선택해 주세요.";
  return null;
}

export function findMissingPageNumbers(names: string[]): number[] {
  const numbered = names
    .map((name) => /(?:^|[^0-9])(\d{1,6})(?=\.[^.]+$)/.exec(name)?.[1])
    .filter((value): value is string => Boolean(value))
    .map(Number);
  if (numbered.length < 2 || numbered.length !== names.length) return [];
  const unique = new Set(numbered);
  const start = Math.min(...unique);
  const end = Math.max(...unique);
  if (end - start > SCAN_MAX_FILES * 2) return [];
  return Array.from({ length: end - start + 1 }, (_, index) => start + index).filter(
    (number) => !unique.has(number),
  );
}

function readOcrLine(line: string, index: number) {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    throw new ScanReviewError(`${index + 1}번째 검수 결과가 JSON 형식이 아닙니다.`);
  }
  if (!raw || typeof raw !== "object")
    throw new ScanReviewError(`${index + 1}번째 검수 결과 형식이 올바르지 않습니다.`);
  const row = raw as Record<string, unknown>;
  const content =
    row.content && typeof row.content === "object" ? (row.content as Record<string, unknown>) : {};
  if (
    typeof row.name !== "string" ||
    typeof row.document_digest !== "string" ||
    !Number.isInteger(row.number) ||
    Number(row.number) < 1 ||
    typeof row.state !== "string" ||
    !Array.isArray(row.flags)
  ) {
    throw new ScanReviewError(`${index + 1}번째 검수 결과에 필수 정보가 없습니다.`);
  }
  const lines = Array.isArray(content.lines) ? content.lines : [];
  const recognized = lines
    .map((entry) =>
      entry && typeof entry === "object" ? (entry as Record<string, unknown>).text : null,
    )
    .filter((value): value is string => typeof value === "string")
    .join("\n");
  const page: OcrPage = {
    name: row.name,
    document_digest: row.document_digest,
    number: Number(row.number),
    state: row.state,
    flags: row.flags.filter((flag): flag is string => typeof flag === "string"),
    text: typeof content.text === "string" ? content.text : recognized,
    engine: typeof content.engine === "string" ? content.engine : null,
  };
  return { page, content };
}

export function parseOcrJsonl(text: string): OcrPage[] {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (lines.length > 10000)
    throw new Error("검수 결과가 10,000줄을 넘습니다. 나누어 선택해 주세요.");
  return lines.map((line, index) => readOcrLine(line, index).page);
}

function readOcrRegion(line: string, index: number, page: OcrPage): OcrRegionReview {
  const { page: result, content } = readOcrLine(line, index);
  if (result.engine !== "handwriting-line") {
    throw new ScanReviewError("로컬 영역 재인식으로 생성한 결과 파일을 선택해 주세요.");
  }
  if (
    result.name !== page.name ||
    result.document_digest !== page.document_digest ||
    result.number !== page.number
  ) {
    throw new ScanReviewError("현재 원본과 파일명, SHA-256, 쪽 번호가 일치하지 않습니다.");
  }
  const imageWidth = Number.isSafeInteger(content.image_width) ? Number(content.image_width) : 0;
  const imageHeight = Number.isSafeInteger(content.image_height) ? Number(content.image_height) : 0;
  if (
    !Array.isArray(content.box) ||
    content.box.length !== 4 ||
    !content.box.every(Number.isSafeInteger)
  ) {
    throw new ScanReviewError("영역 위치가 올바르지 않습니다.");
  }
  const [x, y, width, height] = content.box as [number, number, number, number];
  if (
    x < 0 ||
    y < 0 ||
    width < 1 ||
    height < 1 ||
    width > imageWidth - x ||
    height > imageHeight - y
  ) {
    throw new ScanReviewError("재인식 영역이 원본 쪽 범위를 벗어납니다.");
  }
  return { text: result.text, region: { imageWidth, imageHeight, x, y, width, height } };
}

export function parseOcrRegions(text: string, page: OcrPage): OcrRegionReview[] {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (!lines.length || lines.length > 25) {
    throw new ScanReviewError("현재 쪽에서 재인식한 영역 1~25개의 결과를 선택해 주세요.");
  }
  const reviews = lines.map((line, index) => readOcrRegion(line, index, page));
  if (new Set(reviews.map(({ region }) => JSON.stringify(region))).size !== reviews.length) {
    throw new ScanReviewError(
      "같은 위치의 결과가 두 번 이상 있습니다. 최신 결과를 한 번만 넣어 주세요.",
    );
  }
  return reviews;
}

export function matchOcrPages(
  pages: readonly OcrPage[],
  sources: readonly Pick<ScanItem, "name" | "digest" | "pages">[],
): OcrPage[] {
  const pageCounts = new Map(
    sources.map(({ name, digest, pages }) => [JSON.stringify([name, digest]), pages] as const),
  );
  const matched = new Map<string, OcrPage | null>();
  for (const page of pages) {
    const source = JSON.stringify([page.name, page.document_digest]);
    const count = pageCounts.get(source);
    if (!count || page.number < 1 || page.number > count) continue;
    const key = JSON.stringify([source, page.number]);
    matched.set(key, matched.has(key) ? null : page);
  }
  return Array.from(matched.values()).filter((page): page is OcrPage => page !== null);
}

export async function inspectScanFile(
  file: File,
): Promise<Pick<ScanItem, "pages" | "digest" | "issues" | "width" | "height">> {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error(
      "SHA-256 계산을 지원하지 않는 환경입니다. HTTPS 또는 localhost에서 열어 주세요.",
    );
  }
  const bytes = await file.arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  if (/\.pdf$/i.test(file.name)) {
    const { PDFDocument } = await import("pdf-lib");
    try {
      const pdf = await PDFDocument.load(bytes, { ignoreEncryption: false });
      const pages = pdf.getPageCount();
      return { pages, digest, issues: pages > 1000 ? ["1,000쪽 초과: 장부를 분할해 주세요."] : [] };
    } catch {
      return {
        pages: null,
        digest,
        issues: ["PDF를 열 수 없습니다. 암호 또는 손상을 확인해 주세요."],
      };
    }
  }
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    bitmap.close();
    const issues =
      Math.min(width, height) < 1000 ? ["해상도가 낮아 글씨 확인이 어려울 수 있습니다."] : [];
    return { pages: 1, digest, issues, width, height };
  } catch {
    return { pages: null, digest, issues: ["이미지를 열 수 없습니다. 파일을 다시 확인해 주세요."] };
  }
}
