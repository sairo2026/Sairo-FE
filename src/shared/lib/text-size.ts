/**
 * 글자 크기 설정. 이 기기의 브라우저(localStorage)에만 저장하며 서버로 보내지 않는다.
 * 로그인·로그아웃과 무관하게 같은 기기에서는 그대로 유지된다.
 * 적용은 <html data-text-size="..."> 속성 하나로 하고, 실제 비율은 globals.css가 정한다.
 */
export const TEXT_SIZE_STORAGE_KEY = "sairo-text-size";
export const TEXT_SIZE_ATTRIBUTE = "data-text-size";

export const TEXT_SIZE_OPTIONS = [
  { value: "normal", label: "보통" },
  { value: "large", label: "크게" },
  { value: "xlarge", label: "아주 크게" },
] as const;

export type TextSize = (typeof TEXT_SIZE_OPTIONS)[number]["value"];

export const DEFAULT_TEXT_SIZE: TextSize = "normal";

/** 저장된 값이 허용 목록에 없거나 비어 있으면 '보통'으로 되돌린다. */
export function parseTextSize(raw: unknown): TextSize {
  const found = TEXT_SIZE_OPTIONS.find((option) => option.value === raw);
  return found ? found.value : DEFAULT_TEXT_SIZE;
}

/** 저장소를 못 쓰는 환경(사생활 보호 모드 등)에서도 화면이 깨지지 않게 모든 접근을 감싼다. */
export function readStoredTextSize(): TextSize {
  try {
    return parseTextSize(window.localStorage.getItem(TEXT_SIZE_STORAGE_KEY));
  } catch {
    return DEFAULT_TEXT_SIZE;
  }
}

/** 저장하고 성공 여부를 돌려준다. 저장에 실패해도 현재 화면에는 적용한다. */
export function writeStoredTextSize(size: TextSize): boolean {
  try {
    if (size === DEFAULT_TEXT_SIZE) window.localStorage.removeItem(TEXT_SIZE_STORAGE_KEY);
    else window.localStorage.setItem(TEXT_SIZE_STORAGE_KEY, size);
    return true;
  } catch {
    return false;
  }
}

export function applyTextSize(size: TextSize, root: HTMLElement = document.documentElement): void {
  if (size === DEFAULT_TEXT_SIZE) root.removeAttribute(TEXT_SIZE_ATTRIBUTE);
  else root.setAttribute(TEXT_SIZE_ATTRIBUTE, size);
}

/**
 * 첫 화면이 그려지기 전에 실행하는 짧은 스크립트. 허용 값 목록은 위 상수에서 만들어
 * parseTextSize와 같은 값만 통과시킨다.
 */
const NON_DEFAULT_SIZES = TEXT_SIZE_OPTIONS.map((option) => option.value).filter(
  (value) => value !== DEFAULT_TEXT_SIZE,
);

export const TEXT_SIZE_BOOT_SCRIPT =
  `try{var v=window.localStorage.getItem(${JSON.stringify(TEXT_SIZE_STORAGE_KEY)});` +
  `if(${JSON.stringify(NON_DEFAULT_SIZES)}.indexOf(v)>=0)` +
  `document.documentElement.setAttribute(${JSON.stringify(TEXT_SIZE_ATTRIBUTE)},v)}catch(e){}`;
