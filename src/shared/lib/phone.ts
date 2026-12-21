/**
 * 화면에 보이는 연락처를 전화 연결용 tel: 주소로 바꾼다.
 * 한국 번호(휴대폰·서울·지역번호·070·080·050·대표번호 15xx/16xx/18xx)와 국가번호가 붙은 번호만 허용하고,
 * 형식이 맞지 않으면 null을 돌려줘 화면이 전화 링크를 그리지 않게 한다.
 */

const ALLOWED_CHARACTERS = /^\+?[0-9\s().-]+$/;
const KOREA_COUNTRY_CODE = "82";
const INTERNATIONAL_DIGITS = /^[1-9][0-9]{7,14}$/;

/** 숫자만 남긴 국내 번호가 한국 전화번호 형식인지 본다. */
const KOREAN_NUMBER = new RegExp(
  `^(?:${[
    "01[016789][0-9]{7,8}", // 휴대폰
    "02[0-9]{7,8}", // 서울
    "0[3-6][1-5][0-9]{7,8}", // 지역번호
    "070[0-9]{7,8}", // 인터넷전화
    "080[0-9]{7,8}", // 수신자 부담
    "050[0-9]{8,9}", // 개인번호
    "1[5-8][0-9]{6}", // 대표번호(1588 등)
  ].join("|")})$`,
);

function koreanOrNull(digits: string): string | null {
  return KOREAN_NUMBER.test(digits) ? digits : null;
}

/** 전화 연결에 쓸 숫자열을 만든다. 한국 번호는 0으로 시작하는 국내 형식, 그 밖의 국가번호는 +를 붙여 돌려준다. */
export function normalizeDialNumber(value: string | null | undefined): string | null {
  const text = value?.trim();
  if (!text || !ALLOWED_CHARACTERS.test(text)) return null;
  const digits = text.replace(/\D/g, "");
  if (!text.startsWith("+")) return koreanOrNull(digits);
  if (digits.startsWith(KOREA_COUNTRY_CODE)) {
    // +82 10-1234-5678과 +82 (0)10-1234-5678을 모두 국내 형식으로 맞춘다.
    const national = digits.slice(KOREA_COUNTRY_CODE.length).replace(/^0/, "");
    return koreanOrNull(`0${national}`);
  }
  return INTERNATIONAL_DIGITS.test(digits) ? `+${digits}` : null;
}

/** tel: 주소. 번호가 없거나 형식이 맞지 않으면 null. */
export function toTelHref(value: string | null | undefined): string | null {
  const dial = normalizeDialNumber(value);
  return dial ? `tel:${dial}` : null;
}
