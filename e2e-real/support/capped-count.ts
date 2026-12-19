import type { Page, Response } from "@playwright/test";
import { expect } from "./test";
import { pageApi } from "./flows";

export type ListKind = "customers" | "properties";

const TOTAL_TEXT = /^총 \d{1,3}(,\d{3})+건$/;

export function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return -1;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? -1;
}

export function stats(values: number[]) {
  return {
    n: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    max: percentile(values, 100),
  };
}

type JobBody = { status?: string; totalElements?: number | null; deduplicated?: boolean };

export type ExactCountResult = {
  totalElements: number;
  /** 접수(POST) 응답 시간 */
  acceptMs: number;
  /** 상태 조회(GET) 응답 시간 */
  pollMs: number[];
  /** 버튼을 누른 때부터 화면에 정확한 건수가 보일 때까지 */
  completeMs: number;
  /** 접수 응답이 이미 완료 상태였는지(서버가 최근 결과를 재사용) */
  reused: boolean;
};

function responseMs(response: Response): number {
  const timing = response.request().timing();
  return timing.responseEnd >= 0 ? Math.round(timing.responseEnd) : -1;
}

/**
 * 화면의 '정확한 건수 보기'를 눌러 정확한 건수 작업(count-jobs)의 접수·조회·완료를 잰다.
 * 규모 존재는 작업 결과(totalElements)와 화면 문구 양쪽으로 확인한다.
 */
export async function requestExactCount(
  page: Page,
  kind: ListKind,
  timeoutMs = 180_000,
): Promise<ExactCountResult> {
  const jobs = `/api/${kind}/count-jobs`;
  const pollMs: number[] = [];
  let acceptMs = -1;
  let accepted: JobBody | undefined;
  let last: JobBody | undefined;
  const onResponse = async (response: Response) => {
    const url = new URL(response.url());
    const method = response.request().method();
    if (method === "POST" && url.pathname === jobs) {
      acceptMs = responseMs(response);
      accepted = (await response.json().catch(() => undefined)) as JobBody | undefined;
      last = accepted;
    } else if (method === "GET" && url.pathname.startsWith(`${jobs}/`)) {
      pollMs.push(responseMs(response));
      last = ((await response.json().catch(() => undefined)) as JobBody | undefined) ?? last;
    }
  };
  page.on("response", onResponse);
  const started = Date.now();
  try {
    await page.getByRole("button", { name: "정확한 건수 보기" }).click();
    await expect(page.getByText(TOTAL_TEXT).first()).toBeVisible({ timeout: timeoutMs });
    const completeMs = Date.now() - started;
    const shown = Number((await page.getByText(TOTAL_TEXT).first().innerText()).replace(/\D/g, ""));
    expect(last?.status, "정확한 건수 작업이 완료 상태여야 한다").toBe("SUCCEEDED");
    expect(last?.totalElements, "작업 결과 건수와 화면 건수가 같아야 한다").toBe(shown);
    return {
      totalElements: shown,
      acceptMs,
      pollMs,
      completeMs,
      reused: accepted?.status === "SUCCEEDED",
    };
  } finally {
    page.off("response", onResponse);
  }
}

type SliceItem = { customerId?: number; propertyId?: number };
type SliceBody = {
  items: SliceItem[];
  hasNext: boolean;
  nextCursor?: string | null;
  prevCursor?: string | null;
  hasPrevious?: boolean;
};

const idOf = (item: SliceItem) => String(item.customerId ?? item.propertyId);

async function postSlice(page: Page, kind: ListKind, body: Record<string, unknown>) {
  const started = Date.now();
  const result = await pageApi<SliceBody>(page, "POST", `/api/${kind}/slice`, body);
  const ms = Date.now() - started;
  expect(result.status, `${kind}/slice ${JSON.stringify({ ...body, criteria: undefined })}`).toBe(
    200,
  );
  return { ms, data: result.body, ids: result.body.items.map(idOf) };
}

export type BeyondLimitEvidence = {
  deepOffsetMs: ReturnType<typeof stats>;
  cursorForwardMs: ReturnType<typeof stats>;
  cursorBackwardMs: ReturnType<typeof stats>;
  offsetLastMs: number;
  edgeLastMs: number;
  pagesChecked: number;
  lastPageItems: number;
};

/**
 * 1만 건 너머 접근 증명: 쪽 번호(offset) 한도 직전(page=399)에서 시작해 cursor로 앞으로·뒤로 이동하며 중복·누락이 없는지,
 * 끝으로(edge=LAST)가 정렬의 끝에서 size건을 주고 작업 결과 건수와 정합하는지 확인한다. 합성 격리 데이터에서만 쓴다.
 */
export async function proveAccessBeyondLimit(
  page: Page,
  kind: ListKind,
  total: number,
  options: { size?: number; pages?: number; repeats?: number } = {},
): Promise<BeyondLimitEvidence> {
  const size = options.size ?? 25;
  const pages = options.pages ?? 8;
  const repeats = options.repeats ?? 5;
  const criteria = {};
  expect(total, "정확한 건수가 쪽 번호 한도(1만)를 넘어야 증명할 수 있다").toBeGreaterThan(
    10_000 + size * pages,
  );

  // 깊은 offset 지연(쪽 번호 한도 직전). 첫 요청은 데우기라 제외한다.
  const deepMs: number[] = [];
  let boundary = await postSlice(page, kind, { criteria, size, page: 399 });
  for (let i = 0; i < repeats; i += 1) {
    boundary = await postSlice(page, kind, { criteria, size, page: 399 });
    deepMs.push(boundary.ms);
  }
  expect(boundary.data.hasNext).toBe(true);
  expect(boundary.data.nextCursor, "쪽 번호 응답에도 nextCursor가 있어야 한다").toBeTruthy();

  // 쪽 번호 모드와 cursor 모드의 경계: page=399의 nextCursor로 간 쪽은 page=400과 같은 행이다.
  const offset400 = await postSlice(page, kind, { criteria, size, page: 400 });
  let cursor = boundary.data.nextCursor as string;
  const seen = new Set(boundary.ids);
  const forward: string[][] = [];
  const forwardMs: number[] = [];
  const prevCursors: Array<string | null | undefined> = [];
  for (let step = 0; step < pages; step += 1) {
    const next = await postSlice(page, kind, { criteria, size, cursor });
    forwardMs.push(next.ms);
    expect(next.data.items.length, `cursor 앞으로 ${step + 1}쪽 항목 수`).toBe(size);
    for (const id of next.ids) {
      expect(seen.has(id), `cursor 이동 중 중복 항목 ${id}`).toBe(false);
      seen.add(id);
    }
    expect(next.data.hasPrevious, "cursor 이동 응답은 이전 쪽이 있다").toBe(true);
    expect(next.data.prevCursor).toBeTruthy();
    forward.push(next.ids);
    prevCursors.push(next.data.prevCursor);
    if (step === 0)
      expect(next.ids, "page=399의 nextCursor 쪽은 page=400과 같다").toEqual(offset400.ids);
    if (!next.data.hasNext) break;
    cursor = next.data.nextCursor as string;
  }

  // 뒤로 이동: 마지막 앞쪽에서 prevCursor로 거슬러 올라가며 앞서 본 쪽과 같은 항목(역순 쪽)을 받는다.
  const backwardMs: number[] = [];
  for (let step = forward.length - 1; step >= 1; step -= 1) {
    const prev = prevCursors[step];
    expect(prev).toBeTruthy();
    const back = await postSlice(page, kind, { criteria, size, cursor: prev });
    backwardMs.push(back.ms);
    expect(back.ids, `cursor 뒤로 이동: ${step}쪽`).toEqual(forward[step - 1]);
  }

  // 끝으로: 정렬의 끝에서 size건, 마지막 쪽 offset 응답과 정합.
  const lastOffsetPage = Math.ceil(total / size) - 1;
  const lastOffset = await postSlice(page, kind, { criteria, size, page: lastOffsetPage });
  const edge = await postSlice(page, kind, { criteria, size, edge: "LAST" });
  expect(edge.data.items.length, "끝으로는 끝에서 size건을 준다").toBe(size);
  expect(edge.data.hasNext).toBe(false);
  expect(edge.data.nextCursor ?? null).toBeNull();
  expect(edge.data.hasPrevious).toBe(true);
  expect(edge.data.prevCursor).toBeTruthy();
  expect(
    edge.ids.slice(edge.ids.length - lastOffset.ids.length),
    "작업 결과 건수 기준 마지막 쪽 항목이 끝으로 응답의 끝과 같아야 한다",
  ).toEqual(lastOffset.ids);
  // 끝에서 한 쪽 거슬러 올라가도 끝 쪽 항목과 겹치지 않는다.
  const beforeEdge = await postSlice(page, kind, {
    criteria,
    size,
    cursor: edge.data.prevCursor,
  });
  for (const id of beforeEdge.ids) expect(edge.ids.includes(id)).toBe(false);

  return {
    deepOffsetMs: stats(deepMs),
    cursorForwardMs: stats(forwardMs),
    cursorBackwardMs: stats(backwardMs),
    offsetLastMs: lastOffset.ms,
    edgeLastMs: edge.ms,
    pagesChecked: forward.length,
    lastPageItems: lastOffset.ids.length,
  };
}
