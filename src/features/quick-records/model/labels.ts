const MISSING_LABEL: Record<string, string> = {
  NAME: "이름 없음",
  PHONE: "연락처 없음",
  CATEGORY: "카테고리 미지정",
  ADDRESS: "주소 없음",
  ACTIVATION: "임시저장 상태",
};

/** 부족한 항목의 표시 이름. 모르는 값은 내부 코드를 보이지 않고 묶어서 알린다. */
export function missingLabels(missing: readonly string[]): string[] {
  return [...new Set(missing.map((item) => MISSING_LABEL[item] ?? "확인할 항목 있음"))];
}

/** 대상 종류를 모르면 null이다. 이름만 보이고 이동 링크는 두지 않는다. */
export function recordTarget(targetType: string, targetId: number) {
  if (targetType === "CUSTOMER") {
    return { label: "고객", tone: "blue", href: `/customers/${targetId}` } as const;
  }
  if (targetType === "PROPERTY") {
    return { label: "매물", tone: "teal", href: `/properties/${targetId}` } as const;
  }
  return null;
}

export const QUICK_RECORDS_PATH = "/quick-records";
