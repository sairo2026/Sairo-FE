import { ApiContractError, ApiError, ApiNetworkError } from "@/shared/api/api-error";
import { formatWait } from "@/shared/lib/error-copy";

/** 서버(POST /api/addresses/search)가 받는 검색어 길이. */
export const ADDRESS_QUERY_MIN_LENGTH = 2;
export const ADDRESS_QUERY_MAX_LENGTH = 100;

/** 서버가 받는 글자: 문자·숫자·공백·괄호·하이픈. 이 밖의 글자가 있으면 서버는 400으로 거절한다. */
const ACCEPTED_CHARACTERS = /^[\p{L}\p{N} ()-]+$/u;
const HAS_LETTER = /\p{L}/u;

export type AddressQueryCheck = "ok" | "short" | "too-long" | "format";

/**
 * 서버에 보내기 전에 걸러 낼 수 있는 입력만 확인한다. 서버가 400으로 거절하는 모든 경우를 따라 하지는 않는다
 * (숫자를 앞 글자에 붙여 쓴 경우나 낱말 수 제한 등은 서버 응답으로 알게 된다).
 * 서버는 검색어를 NFKC로 정규화한 뒤 검사하므로 같은 정규화를 거쳐 판단한다.
 */
export function checkAddressQuery(raw: string): AddressQueryCheck {
  const text = raw.trim();
  if (text.length < ADDRESS_QUERY_MIN_LENGTH) return "short";
  if (text.length > ADDRESS_QUERY_MAX_LENGTH) return "too-long";
  const normalized = text.normalize("NFKC");
  if (!ACCEPTED_CHARACTERS.test(normalized) || !HAS_LETTER.test(normalized)) return "format";
  return "ok";
}

/** 서버가 후보를 만들지 못했다고 답한 경우(available:false). 서비스 준비 중인지 일시 오류인지는 알 수 없다. */
export const ADDRESS_UNAVAILABLE_COPY =
  "지금은 주소를 검색할 수 없습니다. 매물 주소를 직접 입력해 주세요.";

export const ADDRESS_EMPTY_COPY =
  "일치하는 주소 후보가 없습니다. 다른 표현으로 검색하거나 주소를 직접 입력해 주세요.";

/** 입력 중에 보이는 조용한 안내. 오류로 표시하지 않는다. */
export const ADDRESS_TYPING_HINT_COPY: Record<
  Exclude<AddressQueryCheck, "ok" | "short">,
  string
> = {
  "too-long": "주소는 100자 이내로 입력해 주세요.",
  format:
    "주소 후보는 글자·숫자·공백·괄호·하이픈으로 찾고 글자가 한 자 이상 있어야 합니다. 그대로 입력해도 됩니다.",
};

/** 429로 입력창 아래에서 기다리는 동안의 안내. 남은 시간은 버튼에 따로 보인다. */
export const ADDRESS_RATE_LIMIT_WAIT_COPY =
  "주소 검색 요청이 많아 잠시 쉬고 있습니다. 그동안은 주소를 직접 입력할 수 있습니다.";

/** 검색 버튼으로 직접 찾을 때, 보내기 전에 걸러 낸 입력에 대한 안내. */
export const ADDRESS_SEARCH_CHECK_COPY: Record<Exclude<AddressQueryCheck, "ok">, string> = {
  short: "도로명이나 지번을 2자 이상 입력해 주세요.",
  "too-long": "주소는 100자 이내로 입력해 주세요.",
  format:
    "도로명이나 지번을 글자와 숫자로 입력해 주세요. 쉼표나 마침표 같은 기호는 지우고 찾아 주세요.",
};

/** 입력 중 서버가 400으로 돌려보낸 경우의 안내(아직 덜 쓴 주소일 수 있어 오류로 보이지 않는다). */
export const ADDRESS_REJECTED_HINT_COPY =
  "도로명이나 지번을 조금 더 입력하면 후보를 찾을 수 있습니다. 숫자는 앞 글자와 띄어 써 주세요.";

export type AddressSearchFailureKind =
  | "format"
  | "rate-limited"
  | "timeout"
  | "offline"
  | "network"
  | "server"
  | "forbidden"
  | "contract"
  | "rejected"
  | "unknown";

export type AddressSearchFailure = {
  kind: AddressSearchFailureKind;
  /** 화면에 보일 문구. 서버가 준 message는 쓰지 않는다. */
  message: string;
  /** 서버가 알려 준 대기 시간(초). 429에서만 있다. */
  retryAfterSeconds?: number;
  /** 같은 검색어로 다시 시도해 볼 만한 실패인지. 429는 대기 뒤에 다시 시도한다. */
  retryable: boolean;
};

const MANUAL_ENTRY = "주소를 직접 입력해 주세요.";

/**
 * 주소 검색 실패를 원인별 문구로 나눈다. 원인을 알 수 없는 경우(5xx, 응답 형식 불일치, 모르는 4xx)에는
 * 인터넷이나 서버 장애라고 단정하지 않는다. 호출자의 취소는 실패가 아니므로 null을 돌려준다.
 */
export function describeAddressSearchFailure(error: unknown): AddressSearchFailure | null {
  if (error instanceof ApiNetworkError) {
    if (error.kind === "aborted") return null;
    if (error.kind === "timeout") {
      return {
        kind: "timeout",
        message: `주소 검색 응답이 지연되고 있습니다. 잠시 뒤 다시 시도하거나 ${MANUAL_ENTRY}`,
        retryable: true,
      };
    }
    if (error.kind === "offline") {
      return {
        kind: "offline",
        message: `인터넷 연결이 끊긴 것으로 보입니다. 연결을 확인한 뒤 다시 시도하거나 ${MANUAL_ENTRY}`,
        retryable: true,
      };
    }
    return {
      kind: "network",
      message: `주소 검색 서버에 연결하지 못했습니다. 잠시 뒤 다시 시도하거나 ${MANUAL_ENTRY}`,
      retryable: true,
    };
  }
  if (error instanceof ApiContractError) {
    return {
      kind: "contract",
      message: `주소 검색 결과를 읽지 못했습니다. ${MANUAL_ENTRY}`,
      retryable: false,
    };
  }
  if (error instanceof ApiError) {
    if (error.status === 400) {
      return {
        kind: "format",
        message:
          "입력한 내용으로는 주소를 찾을 수 없습니다. 도로명이나 지번을 글자와 숫자로 입력하고 숫자는 앞 글자와 띄어 써 주세요.",
        retryable: false,
      };
    }
    if (error.status === 429) {
      const seconds = error.retryAfterSeconds;
      const wait =
        seconds !== undefined && seconds > 0 ? `${formatWait(seconds)} 뒤에` : "잠시 뒤에";
      return {
        kind: "rate-limited",
        message: `주소 검색 요청이 많습니다. ${wait} 다시 검색해 주세요. 그동안은 주소를 직접 입력할 수 있습니다.`,
        retryAfterSeconds: seconds,
        retryable: true,
      };
    }
    if (error.status === 403) {
      return {
        kind: "forbidden",
        message: `이 계정으로는 주소 검색을 사용할 수 없습니다. ${MANUAL_ENTRY}`,
        retryable: false,
      };
    }
    if (error.status === 408) {
      return {
        kind: "timeout",
        message: `주소 검색 응답이 지연되고 있습니다. 잠시 뒤 다시 시도하거나 ${MANUAL_ENTRY}`,
        retryable: true,
      };
    }
    if (error.status >= 500) {
      return {
        kind: "server",
        message: `주소 검색을 처리하지 못했습니다. 잠시 뒤 다시 시도하거나 ${MANUAL_ENTRY}`,
        retryable: true,
      };
    }
    return {
      kind: "rejected",
      message: `지금은 주소 검색을 사용할 수 없습니다. ${MANUAL_ENTRY}`,
      retryable: false,
    };
  }
  return {
    kind: "unknown",
    message: `주소를 검색하지 못했습니다. ${MANUAL_ENTRY}`,
    retryable: true,
  };
}

/**
 * 검색어와 겹치는 부분을 표시용 조각으로 나눈다. 낱말 단위(공백·괄호·하이픈으로 나눈 2자 이상)로 대소문자를 가리지 않고 찾으며
 * HTML이 아니라 조각 배열을 돌려주므로 주소 문자열이 마크업으로 해석되지 않는다.
 */
export function splitAddressHighlights(
  text: string,
  query: string,
): { text: string; match: boolean }[] {
  const terms = [
    ...new Set(
      query
        .split(/[\s()-]+/u)
        .map((term) => term.trim())
        .filter((term) => term.length >= 2),
    ),
  ].sort((a, b) => b.length - a.length);
  if (terms.length === 0) return [{ text, match: false }];
  const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`(${escaped.join("|")})`, "giu");
  const parts: { text: string; match: boolean }[] = [];
  let last = 0;
  for (const found of text.matchAll(pattern)) {
    const start = found.index ?? 0;
    if (found[0].length === 0) continue;
    if (start > last) parts.push({ text: text.slice(last, start), match: false });
    parts.push({ text: found[0], match: true });
    last = start + found[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), match: false });
  return parts.length > 0 ? parts : [{ text, match: false }];
}
