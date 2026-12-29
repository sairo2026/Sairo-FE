/**
 * 약관 본문 없이 약관 종류·제목·이 앱에 들어 있는 버전만 적은 목록이다.
 * 가입·재동의 화면이 "이 버전의 본문을 화면에 보여 줄 수 있는가"만 확인할 때 쓴다.
 * 본문(registry.ts → documents/**)을 가져오면 모든 약관 본문이 그 화면의 번들에 들어가므로,
 * 본문은 사용자가 전문 보기를 열 때만 registry를 동적으로 불러 읽는다.
 * registry.ts와 어긋나지 않도록 catalog.test.ts가 두 곳을 비교한다.
 */
export type LegalCatalogEntry = {
  title: string;
  /** 이 앱이 본문을 가진 버전. 현행 버전이 첫째고 그 예전 표기와 이전 판이 뒤따른다. */
  versions: readonly string[];
};

export const LEGAL_TERMS_CATALOG: Readonly<Record<string, LegalCatalogEntry>> = {
  TOS: { title: "이용약관", versions: ["1.2", "1.1", "1.0"] },
  PRIVACY: {
    title: "개인정보처리방침",
    versions: ["1.2.1", "1.2", "1.1.3", "1.1.2", "1.1.1", "1.1", "1.0"],
  },
  REFUND_POLICY: { title: "환불정책", versions: ["1.1", "1.0"] },
  SUBSCRIPTION_PURCHASE: { title: "구독·결제 약관", versions: ["1.1", "1.0"] },
  MARKETING: { title: "이메일 공지·혜택 안내 수신 동의", versions: ["1.0"] },
};

/**
 * 서버가 주는 termsCode는 임의 문자열이므로 'constructor'·'toString'·'__proto__' 같은 상속 키가 등록된 코드로 읽히지 않게
 * 객체가 직접 가진 키만 인정한다.
 */
function entryOf(termsCode: string): LegalCatalogEntry | undefined {
  return Object.hasOwn(LEGAL_TERMS_CATALOG, termsCode) ? LEGAL_TERMS_CATALOG[termsCode] : undefined;
}

export function legalCatalogTitle(termsCode: string): string | undefined {
  return entryOf(termsCode)?.title;
}

export function isKnownLegalTermsCode(termsCode: string): boolean {
  return entryOf(termsCode) !== undefined;
}

/** 서버 약관 카탈로그가 알린 버전의 본문을 이 앱이 가지고 있는가. */
export function hasLegalCatalogVersion(termsCode: string, version: string): boolean {
  return entryOf(termsCode)?.versions.includes(version) ?? false;
}
