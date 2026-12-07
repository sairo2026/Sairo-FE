/** 신뢰 기기 목록에서 알아볼 수 있도록 브라우저와 운영체제로 기본 기기 이름을 만든다. 서버 판단과 무관한 표시용 값이다. */
export function suggestDeviceLabel(
  userAgent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): string {
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /OPR\/|Opera/.test(userAgent)
      ? "Opera"
      : /Firefox\/|FxiOS\//.test(userAgent)
        ? "Firefox"
        : /Chrome\/|CriOS\//.test(userAgent)
          ? "Chrome"
          : /Safari\//.test(userAgent)
            ? "Safari"
            : "";
  const os = /Windows/.test(userAgent)
    ? "Windows"
    : /Android/.test(userAgent)
      ? "Android"
      : /iPhone|iPad|iPod/.test(userAgent)
        ? "iOS"
        : /Mac OS X|Macintosh/.test(userAgent)
          ? "macOS"
          : /Linux|X11/.test(userAgent)
            ? "Linux"
            : "";
  const parts = [browser, os].filter((part) => part !== "");
  return parts.length > 0 ? parts.join(" · ") : "내 기기";
}
