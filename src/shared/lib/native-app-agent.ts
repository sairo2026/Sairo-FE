/** 사이로 앱이 붙인 사용자 에이전트인지. 화면 문구를 고르는 데만 쓰고 권한 판단에는 쓰지 않는다. */
export function isNativeAppAgent(userAgent: string | null): boolean {
  return /(?:^|\s)SairoApp\//i.test(userAgent ?? "");
}
