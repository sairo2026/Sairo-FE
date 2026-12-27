import { http, HttpResponse } from "msw";
import { errorResponse, mockErrors } from "../error-responses";

/**
 * POST /api/addresses/search 모의 응답. 응답 모양은 서버와 같다: `{available, items:[{roadAddress, jibunAddress|null}]}`
 * (최대 20건). 서버가 돌려줄 수 있는 변형도 흉내 낸다.
 * - 입력이 서버 규칙(글자·숫자·공백·괄호·하이픈 2~100자, 글자 포함)에 맞지 않으면 400
 * - 숫자로 끝나는데 앞 글자와 띄어 쓰지 않은 입력(예: 한누리대로1811)은 400
 * - 카탈로그가 꺼진 경우(available:false)와 한도 초과(429)는 `setMockAddressSearchMode`로 만든다.
 *   브라우저 시연에서는 검색어에 "주소점검"(available:false), "주소한도"(429), "주소장애"(500)를 넣어도 같은 응답이 나온다.
 * 건물명·동·호·면적은 서버가 모르는 값이라 모의 응답에도 없다.
 */
export type MockAddressSearchMode = "normal" | "unavailable" | "rate-limited" | "server-error";

let mode: MockAddressSearchMode = "normal";

export function setMockAddressSearchMode(next: MockAddressSearchMode): void {
  mode = next;
}

export function resetMockAddressSearch(): void {
  mode = "normal";
}

type MockAddress = { roadAddress: string; jibunAddress: string | null };

const ADDRESSES: MockAddress[] = [
  { roadAddress: "세종특별자치시 한누리대로 1811", jibunAddress: "세종특별자치시 반곡동 899" },
  { roadAddress: "서울특별시 성북구 정릉로 77", jibunAddress: "서울특별시 성북구 정릉동 100-5" },
  { roadAddress: "서울특별시 성북구 정릉로 77-1", jibunAddress: "서울특별시 성북구 정릉동 100-6" },
  { roadAddress: "서울특별시 성북구 장위로 200", jibunAddress: "서울특별시 성북구 장위동 210-3" },
  { roadAddress: "서울특별시 종로구 시험로 1", jibunAddress: "서울특별시 종로구 시험동 1" },
  { roadAddress: "서울특별시 종로구 종로 1", jibunAddress: "서울특별시 종로구 청진동 70" },
  { roadAddress: "서울특별시 강남구 테헤란로 152", jibunAddress: "서울특별시 강남구 역삼동 737" },
  { roadAddress: "서울특별시 강남구 테헤란로 521", jibunAddress: "서울특별시 강남구 삼성동 159" },
  { roadAddress: "부산광역시 해운대구 해운대해변로 264", jibunAddress: null },
  {
    roadAddress: "경기도 성남시 분당구 판교역로 235",
    jibunAddress: "경기도 성남시 분당구 삼평동 681",
  },
  { roadAddress: "인천광역시 연수구 송도과학로 32", jibunAddress: "인천광역시 연수구 송도동 7-50" },
  { roadAddress: "대구광역시 중구 공평로 88", jibunAddress: "대구광역시 중구 동인동1가 2-1" },
];

const ACCEPTED = /^[\p{L}\p{N} ()-]{2,100}$/u;
const TRAILING_NUMBER = /(?:^| +)(산 *)?[0-9]+(?: *- *[0-9]+)?$/u;

function isAcceptedQuery(raw: string): boolean {
  const normalized = raw.normalize("NFKC").trim();
  if (!ACCEPTED.test(normalized) || !/\p{L}/u.test(normalized)) return false;
  if (!TRAILING_NUMBER.test(normalized) && /\p{N}$/u.test(normalized)) return false;
  return true;
}

function tokensOf(address: MockAddress): string[] {
  return `${address.roadAddress} ${address.jibunAddress ?? ""}`
    .split(/[^\p{L}\p{N}-]+/u)
    .filter((token) => token !== "");
}

/** 낱말마다 어떤 주소 낱말의 앞부분이어야 한다(숫자는 정확히 일치). 서버의 앞부분 일치 검색을 단순하게 따라 한다. */
function matches(address: MockAddress, query: string): boolean {
  const tokens = tokensOf(address);
  const terms = query
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}-]+/u)
    .filter((term) => term !== "");
  return terms.every((term) =>
    /^[0-9-]+$/.test(term)
      ? tokens.some((token) => token === term)
      : tokens.some((token) => token.startsWith(term)),
  );
}

export const addressHandlers = [
  http.post("/api/addresses/search", async ({ request }) => {
    const body = (await request.json().catch(() => null)) as { query?: unknown } | null;
    const query = typeof body?.query === "string" ? body.query : "";
    if (!isAcceptedQuery(query)) {
      return mockErrors.validation([
        {
          field: "query",
          code: "INVALID_VALUE",
          message: "도로명 또는 지번 기본 주소를 입력해 주세요.",
        },
      ]);
    }
    if (mode === "rate-limited" || query.includes("주소한도")) {
      return mockErrors.rateLimited(60);
    }
    if (mode === "server-error" || query.includes("주소장애")) {
      return errorResponse(500, "INTERNAL_ERROR", "일시적인 오류가 발생했습니다.");
    }
    if (mode === "unavailable" || query.includes("주소점검")) {
      return HttpResponse.json(
        { available: false, items: [] },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    const items = ADDRESSES.filter((address) => matches(address, query)).slice(0, 20);
    return HttpResponse.json(
      { available: true, items },
      { headers: { "Cache-Control": "no-store" } },
    );
  }),
];
