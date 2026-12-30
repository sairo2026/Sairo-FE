import { isDealType } from "./labels";

/** 고객 목록의 상세 조건. 입력 그대로의 글자이며 빈 값은 조건 없음이다. 예산은 만원 단위다. */
export type CustomerFilterValues = {
  manager: string;
  dealType: string;
  category: string;
  region: string;
  budgetMin: string;
  budgetMax: string;
};

export const EMPTY_CUSTOMER_FILTER: CustomerFilterValues = {
  manager: "",
  dealType: "",
  category: "",
  region: "",
  budgetMin: "",
  budgetMax: "",
};

export const REGION_MAX_LENGTH = 100;
const WON_PER_MAN = 10_000;
const BUDGET_PATTERN = /^\d{1,9}$/;

/**
 * 주소에서 되살린 값을 요청 전에 확인한다. 쓸 수 없는 값은 고쳐 쓰지 않고 빼며, 무엇을 뺐는지 dropped로 알린다.
 */
export function readCustomerFilter(values: CustomerFilterValues): {
  values: CustomerFilterValues;
  dropped: readonly string[];
} {
  const dropped: string[] = [];
  const keep = (value: string, isAllowed: boolean, label: string) => {
    if (value === "" || isAllowed) return value;
    dropped.push(label);
    return "";
  };
  const id = (value: string, label: string) => keep(value, /^[1-9]\d{0,14}$/.test(value), label);
  const manager = id(values.manager, "담당자");
  const dealType = keep(values.dealType, isDealType(values.dealType), "희망 거래유형");
  const category = id(values.category, "희망 매물 종류");
  const region = keep(
    values.region,
    values.region.length <= REGION_MAX_LENGTH,
    `희망 지역(${REGION_MAX_LENGTH}자 초과)`,
  );
  let { budgetMin, budgetMax } = values;
  if (!dealType && (budgetMin || budgetMax)) {
    dropped.push("예산(거래유형 없음)");
    budgetMin = "";
    budgetMax = "";
  }
  budgetMin = keep(budgetMin, BUDGET_PATTERN.test(budgetMin), "최소 예산(만원 단위 숫자가 아님)");
  budgetMax = keep(budgetMax, BUDGET_PATTERN.test(budgetMax), "최대 예산(만원 단위 숫자가 아님)");
  if (budgetMin && budgetMax && Number(budgetMin) > Number(budgetMax)) {
    dropped.push("예산 범위(최대가 최소보다 작음)");
    budgetMin = "";
    budgetMax = "";
  }
  return { values: { manager, dealType, category, region, budgetMin, budgetMax }, dropped };
}

export function countCustomerFilter(values: CustomerFilterValues): number {
  const { budgetMin, budgetMax, ...rest } = values;
  const others = Object.values(rest).filter((value) => value !== "").length;
  return others + (budgetMin !== "" || budgetMax !== "" ? 1 : 0);
}

/** 적용하기 전에 고칠 점. 없으면 undefined. */
export function customerFilterError(values: CustomerFilterValues): string | undefined {
  const { dealType, budgetMin, budgetMax, region } = values;
  if (region.trim().length > REGION_MAX_LENGTH) {
    return `희망 지역은 ${REGION_MAX_LENGTH}자까지 입력해 주세요.`;
  }
  if (!budgetMin && !budgetMax) return undefined;
  if (!dealType) return "예산으로 찾으려면 거래유형을 먼저 골라 주세요.";
  if ([budgetMin, budgetMax].some((value) => value !== "" && !BUDGET_PATTERN.test(value))) {
    return "예산은 만원 단위의 숫자로 입력해 주세요.";
  }
  if (budgetMin && budgetMax && Number(budgetMin) > Number(budgetMax)) {
    return "최대 예산을 최소 예산보다 크거나 같게 입력해 주세요.";
  }
  return undefined;
}

/** 서버에 보낼 조건. 빈 값은 보내지 않고 예산은 원 단위로 바꾼다. */
export function toCustomerCriteria(values: CustomerFilterValues) {
  const number = (value: string, unit = 1) => (value === "" ? undefined : Number(value) * unit);
  return {
    managingMembershipId: number(values.manager),
    dealType: values.dealType || undefined,
    categoryId: number(values.category),
    region: values.region.trim() || undefined,
    budgetMin: number(values.budgetMin, WON_PER_MAN),
    budgetMax: number(values.budgetMax, WON_PER_MAN),
  };
}
