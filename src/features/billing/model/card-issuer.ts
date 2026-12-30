const ISSUER_NAMES: Record<string, string> = {
  "11": "KB국민카드",
  "15": "카카오뱅크",
  "21": "하나카드",
  "24": "토스뱅크",
  "30": "한국산업은행",
  "31": "BC카드",
  "33": "우리BC카드",
  "34": "Sh수협은행",
  "35": "전북은행",
  "36": "씨티카드",
  "37": "우체국예금보험",
  "38": "새마을금고",
  "39": "저축은행중앙회",
  "3A": "케이뱅크",
  "3C": "유니온페이",
  "3K": "기업비씨",
  "41": "신한카드",
  "42": "제주은행",
  "46": "광주은행",
  "4J": "JCB",
  "4M": "마스터카드",
  "4V": "비자",
  "51": "삼성카드",
  "61": "현대카드",
  "62": "신협",
  "6D": "다이너스클럽",
  "71": "롯데카드",
  "7A": "아메리칸 익스프레스",
  "91": "NH농협카드",
  W1: "우리카드",
};

const UNKNOWN_ISSUER = "카드";
const ISSUER_CODE_PATTERN = /^[0-9A-Za-z]{2}$/;

/** 서버가 주는 발급사 값(토스 issuerCode 또는 이미 이름)을 화면용 이름으로 바꾼다. 모르는 코드는 "카드"로 표시한다. */
export function cardIssuerName(raw: string | null | undefined): string {
  const value = raw?.trim();
  if (!value) return UNKNOWN_ISSUER;
  if (ISSUER_CODE_PATTERN.test(value)) return ISSUER_NAMES[value.toUpperCase()] ?? UNKNOWN_ISSUER;
  return value;
}

/**
 * 카드번호 끝부분 표시. 결제대행사가 마지막 자리를 가린 번호를 주면 서버 값이 "123*"처럼 온다.
 * 그대로 "끝자리"라고 쓰면 실제 카드의 끝 네 자리와 달라 보이므로 아는 자리만 정확히 말한다. 서버가 모르는 번호는 말하지 않는다.
 */
export function cardTail(last4: string | null | undefined): string | null {
  const value = last4?.trim();
  if (!value) return null;
  if (/^\d{4}$/.test(value)) return `끝자리 ${value}`;
  const digits = value.replace(/\*/g, "");
  if (/^\d{1,3}\*+$/.test(value) && value.length === 4) {
    return `끝 4자리 중 앞 ${digits.length}자리 ${digits}`;
  }
  return /^\*+\d{1,3}$/.test(value) ? `끝자리 ${digits}` : null;
}

/** 결제수단 표시 한 줄. 예: "토스뱅크 끝자리 0000". 번호를 모르면 발급사만, 발급사도 모르면 "등록한 카드"로 보인다. */
export function cardLabel(
  issuer: string | null | undefined,
  last4: string | null | undefined,
): string {
  const tail = cardTail(last4);
  const name = cardIssuerName(issuer);
  if (tail) return `${name} ${tail}`;
  return name === UNKNOWN_ISSUER ? "등록한 카드" : name;
}

/** 지금 등록된 카드를 알리는 문장. 발급사와 번호를 모두 모르면 등록된 사실만 말한다. */
export function currentCardSentence(
  issuer: string | null | undefined,
  last4: string | null | undefined,
): string {
  if (cardIssuerName(issuer) === UNKNOWN_ISSUER && !cardTail(last4)) {
    return "현재 카드가 등록되어 있습니다.";
  }
  return `현재 등록된 카드 ${cardLabel(issuer, last4)}.`;
}
