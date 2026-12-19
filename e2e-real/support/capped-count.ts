import type { Page, Response } from "@playwright/test";
import { expect } from "./test";
import { pageApi } from "./flows";

export type ListKind = "customers" | "properties";

/** 규모 증명에서 정확한 건수 작업 완료를 기다리는 상한(판정 기준 아님). */
export const SCALE_PROOF_WAIT_MS = 180_000;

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
  /** 버튼을 누른 때부터 화면에 정확한 건수가 보일 때까지(초, 소수 첫째 자리) */
  completeSec: number;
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
  /** 완료 대기 상한. 기존 단계는 기존 값(120_000)을 넘기고, 규모 증명은 기본값을 쓴다. */
  timeoutMs = SCALE_PROOF_WAIT_MS,
): Promise<ExactCountResult> {
  const jobs = `/api/${kind}/count-jobs`;
  const pollMs: number[] = [];
  let acceptMs = -1;
  let accepted: JobBody | undefined;
  let last: JobBody | undefined;
  const pending: Array<Promise<void>> = [];
  const read = async (response: Response) => {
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
  const onResponse = (response: Response) => {
    pending.push(read(response));
  };
  page.on("response", onResponse);
  const started = Date.now();
  try {
    await page.getByRole("button", { name: "정확한 건수 보기" }).click();
    await expect(page.getByText(TOTAL_TEXT).first()).toBeVisible({ timeout: timeoutMs });
    const completeSec = Math.round((Date.now() - started) / 100) / 10;
    await Promise.all(pending);
    const shown = Number((await page.getByText(TOTAL_TEXT).first().innerText()).replace(/\D/g, ""));
    expect(last?.status, "정확한 건수 작업이 완료 상태여야 한다").toBe("SUCCEEDED");
    expect(last?.totalElements, "작업 결과 건수와 화면 건수가 같아야 한다").toBe(shown);
    return {
      totalElements: shown,
      acceptMs,
      pollMs,
      completeSec,
      reused: accepted?.status === "SUCCEEDED",
    };
  } finally {
    page.off("response", onResponse);
  }
}

/** 항목 번호 배열 비교. 실패 시 번호 자체는 내보내지 않고 길이·불일치 개수·첫 불일치 위치만 알린다. */
function expectSameIds(actual: string[], expected: string[], label: string) {
  let mismatches = Math.abs(actual.length - expected.length);
  let first = -1;
  for (let i = 0; i < Math.min(actual.length, expected.length); i += 1) {
    if (actual[i] !== expected[i]) {
      mismatches += 1;
      if (first < 0) first = i;
    }
  }
  expect(
    mismatches,
    `${label}: 길이 ${actual.length}/${expected.length}, 불일치 ${mismatches}건, 첫 불일치 위치 ${first}`,
  ).toBe(0);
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
  // 실패 메시지에는 요청 종류(위치 방식)와 상태만 담는다. cursor·edge 값(행 번호·시각 포함)은 내보내지 않는다.
  const mode = body.cursor !== undefined ? "cursor" : body.edge !== undefined ? "edge" : "page";
  expect(result.status, `${kind}/slice ${mode} 응답 상태`).toBe(200);
  return { ms, data: result.body, ids: result.body.items.map(idOf) };
}

export type BeyondLimitEvidence = {
  /** 깊은 offset(page=399) 지연. 첫 값(데우기)은 따로 남기고 통계에서 뺀다. 지연은 모두 ms이며 기록일 뿐 판정 증거가 아니다. */
  deepOffset399FirstMs: number;
  deepOffset399: ReturnType<typeof stats>;
  cursorForward: ReturnType<typeof stats>;
  cursorBackward: ReturnType<typeof stats>;
  offsetLast: ReturnType<typeof stats>;
  edgeLast: ReturnType<typeof stats>;
  pagesChecked: number;
  lastPageItems: number;
};

/**
 * 1만 건 너머 접근 증명: 쪽 번호(offset) 한도 직전(page=399)에서 시작해 cursor로 앞으로·뒤로 이동하며 쪽마다 같은 위치의
 * offset 응답과 항목이 같은지(중복·누락 없음), 끝으로(edge=LAST)가 정렬의 끝에서 size건을 주고 작업 결과 건수 기준 마지막 쪽과
 * 정확히 맞는지 확인한다. 지연은 기록일 뿐 판정 증거가 아니다. 합성 격리 데이터에서만 쓰고, 실패 메시지에는 건수·시간·상태만 담는다
 * (cursor 토큰·항목 번호를 내보내지 않는다).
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

  // 깊은 offset 지연(쪽 번호 한도 직전). 첫 요청은 데우기라 따로 기록하고 통계에서 뺀다.
  const deepMs: number[] = [];
  let boundary = await postSlice(page, kind, { criteria, size, page: 399 });
  const deepOffsetFirstMs = boundary.ms;
  for (let i = 0; i < repeats; i += 1) {
    boundary = await postSlice(page, kind, { criteria, size, page: 399 });
    deepMs.push(boundary.ms);
  }
  expect(boundary.data.hasNext).toBe(true);
  expect(boundary.data.nextCursor, "쪽 번호 응답에도 nextCursor가 있어야 한다").toBeTruthy();

  // 쪽 번호 모드와 cursor 모드의 경계: page=399의 nextCursor로 간 k번째 쪽은 page=400+k의 offset 응답과 같은 항목이다.
  let cursor = boundary.data.nextCursor as string;
  const seen = new Set(boundary.ids);
  const forward: string[][] = [];
  const offsetPages: string[][] = [];
  const forwardMs: number[] = [];
  const prevCursors: Array<string | null | undefined> = [];
  for (let step = 0; step < pages; step += 1) {
    const next = await postSlice(page, kind, { criteria, size, cursor });
    const offset = await postSlice(page, kind, { criteria, size, page: 400 + step });
    forwardMs.push(next.ms);
    expect(next.data.items.length, `cursor 앞으로 ${step + 1}쪽 항목 수`).toBe(size);
    expectSameIds(next.ids, offset.ids, `cursor 앞으로 ${step + 1}쪽과 같은 위치 offset 응답`);
    expect(
      next.ids.every((id) => !seen.has(id)),
      `cursor 이동 중 ${step + 1}쪽에 앞서 본 항목이 다시 나왔다`,
    ).toBe(true);
    for (const id of next.ids) seen.add(id);
    expect(next.data.hasPrevious, "cursor 이동 응답은 이전 쪽이 있다").toBe(true);
    expect(next.data.prevCursor).toBeTruthy();
    forward.push(next.ids);
    offsetPages.push(offset.ids);
    prevCursors.push(next.data.prevCursor);
    if (!next.data.hasNext) break;
    cursor = next.data.nextCursor as string;
  }

  // 뒤로 이동: prevCursor로 거슬러 올라가며 앞서 본 쪽이자 같은 위치 offset 응답과 같은 항목을 받는다.
  const backwardMs: number[] = [];
  for (let step = forward.length - 1; step >= 1; step -= 1) {
    const prev = prevCursors[step];
    expect(prev).toBeTruthy();
    const back = await postSlice(page, kind, { criteria, size, cursor: prev });
    backwardMs.push(back.ms);
    expectSameIds(back.ids, forward[step - 1] ?? [], `cursor 뒤로 이동 ${step}쪽과 앞서 본 쪽`);
    expectSameIds(
      back.ids,
      offsetPages[step - 1] ?? [],
      `cursor 뒤로 이동 ${step}쪽과 offset 응답`,
    );
  }

  // 끝으로: 정렬의 끝에서 size건. 작업 결과 건수 기준 마지막 쪽 offset 응답과 정확히 맞고, 그 다음 쪽은 비어 있다.
  const lastOffsetPage = Math.ceil(total / size) - 1;
  const expectedLast = ((total - 1) % size) + 1;
  const lastOffsetMs: number[] = [];
  const edgeMs: number[] = [];
  let lastOffset = await postSlice(page, kind, { criteria, size, page: lastOffsetPage });
  let edge = await postSlice(page, kind, { criteria, size, edge: "LAST" });
  lastOffsetMs.push(lastOffset.ms);
  edgeMs.push(edge.ms);
  for (let i = 1; i < repeats; i += 1) {
    lastOffset = await postSlice(page, kind, { criteria, size, page: lastOffsetPage });
    edge = await postSlice(page, kind, { criteria, size, edge: "LAST" });
    lastOffsetMs.push(lastOffset.ms);
    edgeMs.push(edge.ms);
  }
  expect(lastOffset.ids.length, "작업 결과 건수 기준 마지막 쪽의 항목 수").toBe(expectedLast);
  const beyondEnd = await postSlice(page, kind, { criteria, size, page: lastOffsetPage + 1 });
  expect(
    beyondEnd.ids.length,
    "마지막 쪽 다음 쪽은 비어 있어야 한다(건수가 과대 보고되지 않음)",
  ).toBe(0);
  expect(edge.data.items.length, "끝으로는 끝에서 size건을 준다").toBe(size);
  expect(edge.data.hasNext).toBe(false);
  expect(Boolean(edge.data.nextCursor), "끝으로 응답에 다음 cursor가 없어야 한다").toBe(false);
  expect(edge.data.hasPrevious).toBe(true);
  expect(edge.data.prevCursor).toBeTruthy();
  expectSameIds(
    edge.ids.slice(edge.ids.length - lastOffset.ids.length),
    lastOffset.ids,
    "끝으로 응답의 끝과 마지막 쪽",
  );
  // 끝에서 한 쪽 거슬러 올라가도 끝 쪽 항목과 겹치지 않고 size건이 온다.
  const beforeEdge = await postSlice(page, kind, {
    criteria,
    size,
    cursor: edge.data.prevCursor,
  });
  expect(beforeEdge.ids.length, "끝 앞쪽 항목 수").toBe(size);
  expect(
    beforeEdge.ids.every((id) => !edge.ids.includes(id)),
    "끝 앞쪽이 끝 쪽과 겹친다",
  ).toBe(true);

  return {
    deepOffset399FirstMs: deepOffsetFirstMs,
    deepOffset399: stats(deepMs),
    cursorForward: stats(forwardMs),
    cursorBackward: stats(backwardMs),
    offsetLast: stats(lastOffsetMs),
    edgeLast: stats(edgeMs),
    pagesChecked: forward.length,
    lastPageItems: lastOffset.ids.length,
  };
}
