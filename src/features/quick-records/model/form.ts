import { SENSITIVE_DATA_MESSAGE, hasResidentNumber } from "@/features/customer/model/form";
import { PROCESSING_BASES } from "@/features/customer/model/labels";
import { CUSTOMER_COLLECTION_COPY } from "@/features/customer/model/legal-copy";
import {
  CONTACT_NUMBER_ERROR,
  TEXT_LIMITS,
  countCodePoints,
  isContactNumber,
  normalizeContactNumber,
  trimContactNumber,
} from "@/shared/lib/format";
import { htmlMarkupError } from "@/shared/lib/html-markup";
import { objectParticle, topicParticle } from "@/shared/lib/korean";
import type {
  CustomerDefaults,
  CustomerDefaultsRequest,
  QuickCustomerRequest,
  QuickPropertyRequest,
} from "../api/wire";

export type QuickTarget = "customer" | "property";

export type QuickFormValues = {
  customerName: string;
  customerPhone: string;
  customerMemo: string;
  propertyName: string;
  propertyCategoryId: string;
  propertyMemo: string;
};

export type QuickFormErrors = Partial<Record<keyof QuickFormValues, string>>;

export const EMPTY_QUICK_FORM: QuickFormValues = {
  customerName: "",
  customerPhone: "",
  customerMemo: "",
  propertyName: "",
  propertyCategoryId: "",
  propertyMemo: "",
};

const TARGET_FIELDS: Record<QuickTarget, ReadonlyArray<keyof QuickFormValues>> = {
  customer: ["customerName", "customerPhone", "customerMemo"],
  property: ["propertyName", "propertyCategoryId", "propertyMemo"],
};

/** 저장한 대상의 칸만 비운다. 다른 대상에 적던 내용은 남긴다. */
export function clearQuickTarget(values: QuickFormValues, target: QuickTarget): QuickFormValues {
  return {
    ...values,
    ...Object.fromEntries(TARGET_FIELDS[target].map((key) => [key, EMPTY_QUICK_FORM[key]])),
  };
}

export function hasQuickInput(values: QuickFormValues, target: QuickTarget): boolean {
  return TARGET_FIELDS[target].some((key) => values[key].trim() !== "");
}

function lengthError(label: string, value: string, max: number): string | undefined {
  return countCodePoints(value.trim()) > max
    ? `${topicParticle(label)} ${max}자 이하로 입력해 주세요.`
    : undefined;
}

function compact<T extends string>(errors: Partial<Record<T, string | undefined>>) {
  return Object.fromEntries(
    Object.entries(errors).filter(([, message]) => message !== undefined),
  ) as Partial<Record<T, string>>;
}

function personalTextError(value: string): string | undefined {
  return hasResidentNumber(value) ? SENSITIVE_DATA_MESSAGE : htmlMarkupError(value);
}

/** requiresCategory는 서버가 분류 없는 매물 저장을 아직 열지 않은 경우다. */
export function validateQuickForm(
  target: QuickTarget,
  values: QuickFormValues,
  requiresCategory: boolean,
): QuickFormErrors {
  if (target === "property") {
    const name = values.propertyName.trim();
    return compact<keyof QuickFormValues>({
      propertyName:
        name === ""
          ? `${objectParticle("매물명")} 입력해 주세요.`
          : (lengthError("매물명", name, TEXT_LIMITS.title) ?? htmlMarkupError(name)),
      propertyCategoryId:
        requiresCategory && values.propertyCategoryId === ""
          ? "카테고리를 선택해 주세요."
          : undefined,
      propertyMemo:
        lengthError("메모", values.propertyMemo, TEXT_LIMITS.bodyMemo) ??
        htmlMarkupError(values.propertyMemo),
    });
  }
  const name = values.customerName.trim();
  const phone = trimContactNumber(values.customerPhone);
  return compact<keyof QuickFormValues>({
    customerName:
      name === "" && phone === null
        ? "이름이나 연락처 중 하나를 입력해 주세요."
        : (lengthError("이름", name, TEXT_LIMITS.title) ?? personalTextError(name)),
    customerPhone: phone !== null && !isContactNumber(phone) ? CONTACT_NUMBER_ERROR : undefined,
    customerMemo:
      lengthError("메모", values.customerMemo, TEXT_LIMITS.bodyMemo) ??
      personalTextError(values.customerMemo),
  });
}

export function toQuickCustomer(values: QuickFormValues): QuickCustomerRequest {
  const name = values.customerName.trim();
  const phone = normalizeContactNumber(values.customerPhone);
  const memo = values.customerMemo.trim();
  return {
    ...(name ? { name } : {}),
    ...(phone ? { phone } : {}),
    ...(memo ? { memo } : {}),
  };
}

export function toQuickProperty(values: QuickFormValues): QuickPropertyRequest {
  const memo = values.propertyMemo.trim();
  return {
    name: values.propertyName.trim(),
    ...(values.propertyCategoryId ? { categoryId: Number(values.propertyCategoryId) } : {}),
    ...(memo ? { memo } : {}),
  };
}

export type DefaultsFormValues = {
  dataSource: string;
  processingBasis: string;
  dataPurpose: string;
  retentionMonths: string;
};
export type DefaultsFormErrors = Partial<Record<keyof DefaultsFormValues, string>>;

export const RETENTION_MONTHS_MAX = 120;

/**
 * 고객 빠른 저장에 쓸 기본값이 정해져 있는지. 서버가 정했다고 해도 수집 경로·처리 근거·수집 목적·보유 기한 중
 * 하나라도 비어 있거나 정할 수 없는 값이면 정하지 않은 것으로 본다.
 */
export function hasCustomerDefaults(
  defaults: CustomerDefaults | undefined,
): defaults is CustomerDefaults & {
  dataSource: string;
  processingBasis: string;
  dataPurpose: string;
  retentionMonths: number;
} {
  const months = defaults?.retentionMonths ?? 0;
  return (
    defaults !== undefined &&
    defaults.configured &&
    (defaults.dataSource ?? "").trim() !== "" &&
    (PROCESSING_BASES as readonly string[]).includes(defaults.processingBasis ?? "") &&
    (defaults.dataPurpose ?? "").trim() !== "" &&
    months >= 1 &&
    months <= RETENTION_MONTHS_MAX
  );
}

/** 정한 값이 없으면 모두 빈 칸이다. 화면이 값을 골라 주지 않는다. */
export function defaultsFormFrom(defaults: CustomerDefaults | undefined): DefaultsFormValues {
  const saved = defaults?.configured ? defaults : undefined;
  return {
    dataSource: saved?.dataSource ?? "",
    processingBasis: saved?.processingBasis ?? "",
    dataPurpose: saved?.dataPurpose ?? "",
    retentionMonths: saved?.retentionMonths ? String(saved.retentionMonths) : "",
  };
}

export function validateDefaultsForm(values: DefaultsFormValues): DefaultsFormErrors {
  const source = values.dataSource.trim();
  const purpose = values.dataPurpose.trim();
  const months = Number(values.retentionMonths);
  return compact<keyof DefaultsFormValues>({
    dataSource:
      source === ""
        ? `${objectParticle("수집 경로")} 입력해 주세요.`
        : lengthError("수집 경로", source, 100),
    processingBasis: (PROCESSING_BASES as readonly string[]).includes(values.processingBasis)
      ? undefined
      : CUSTOMER_COLLECTION_COPY.basisMissing,
    dataPurpose:
      purpose === ""
        ? `${objectParticle("수집 목적")} 입력해 주세요.`
        : lengthError("수집 목적", purpose, 200),
    retentionMonths:
      values.retentionMonths.trim() !== "" && months >= 1 && months <= RETENTION_MONTHS_MAX
        ? undefined
        : `보유 기한을 1~${RETENTION_MONTHS_MAX}개월로 입력해 주세요.`,
  });
}

export function toDefaultsRequest(values: DefaultsFormValues): CustomerDefaultsRequest {
  return {
    dataSource: values.dataSource.trim(),
    processingBasis: values.processingBasis,
    dataPurpose: values.dataPurpose.trim(),
    retentionMonths: Number(values.retentionMonths),
  };
}

/** 서버에 저장된 값이 방금 보낸 값과 같은지. 응답을 받지 못한 저장이 실제로 반영됐는지 가릴 때 쓴다. */
export function isSameDefaults(
  defaults: CustomerDefaults,
  request: CustomerDefaultsRequest,
): boolean {
  return (
    defaults.configured &&
    defaults.dataSource === request.dataSource &&
    defaults.processingBasis === request.processingBasis &&
    defaults.dataPurpose === request.dataPurpose &&
    defaults.retentionMonths === request.retentionMonths
  );
}
