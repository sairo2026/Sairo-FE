import { countCodePoints } from "@/shared/lib/format";
import {
  DOCUMENT_PARTS_ENABLED,
  UPLOAD_MAX_BYTES,
  UPLOAD_MAX_LABEL,
} from "@/shared/lib/upload-limit";
import { hasFinalConsonant, objectParticle, topicParticle } from "@/shared/lib/korean";

export { hasFinalConsonant, objectParticle, topicParticle };
import { EVIDENCE_TYPES } from "./labels";
import type { EvidenceType } from "./labels";

export type FieldErrors<K extends string> = Partial<Record<K, string>>;

import { isContactNumber } from "@/shared/lib/format";
import { EVIDENCE_NOTICE_COPY } from "./legal-copy";

export const EVIDENCE_MAX_BYTES = DOCUMENT_PARTS_ENABLED ? 10 * 1024 * 1024 : UPLOAD_MAX_BYTES;
const EVIDENCE_MAX_LABEL = DOCUMENT_PARTS_ENABLED ? "10MB" : UPLOAD_MAX_LABEL;
export const EVIDENCE_LIMIT_COPY = DOCUMENT_PARTS_ENABLED
  ? "PDF, JPG, PNG 파일을 한 장당 최대 10MB까지 올릴 수 있습니다."
  : "PDF, JPG, PNG 파일을 한 장당 최대 4MB, 모두 합해 4MB까지 올릴 수 있습니다.";
/** 나눠 보내지 않는 증빙은 한 요청에 모든 파일을 함께 보내므로 파일 한 장이 아니라 합계가 운영 요청 본문 한도를 넘지 않아야 한다. */
export const EVIDENCE_TOTAL_MAX_BYTES = UPLOAD_MAX_BYTES;
export const EVIDENCE_TOTAL_ERROR =
  "선택한 파일을 모두 합해 4MB 이하여야 합니다. 파일 크기를 줄여 다시 선택해 주세요.";
const EVIDENCE_MIME_PATTERN = /^(image\/(png|jpe?g)|application\/pdf)$/i;
const EVIDENCE_EXTENSION_PATTERN = /\.(png|jpe?g|pdf)$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type EntityType = "INDIVIDUAL" | "CORPORATION";

export type RegistrationValues = {
  entityType: EntityType;
  registrationAuthority: string;
  realEstateLicenseNumber: string;
  businessRegistrationNumber: string;
  requestedOfficeName: string;
  requestedRepresentativeName: string;
  requestedRepresentativePhone: string;
  requestedAddress: string;
  applicantRegistrationRelation: string;
};

export type RegistrationField = keyof RegistrationValues;

function tooLong(value: string, max: number): boolean {
  return countCodePoints(value.trim()) > max;
}

function requiredText(value: string, max: number, label: string): string | undefined {
  if (value.trim() === "") return `${objectParticle(label)} 입력해 주세요.`;
  if (tooLong(value, max)) return `${topicParticle(label)} ${max}자 이하로 입력해 주세요.`;
  return undefined;
}

export function formatBusinessNumber(input: string): string {
  const digits = input.replace(/\D/g, "").slice(0, 10);
  if (digits.length <= 3) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

export function validateRegistration(values: RegistrationValues): FieldErrors<RegistrationField> {
  const errors: FieldErrors<RegistrationField> = {};
  const checks: Array<[RegistrationField, string | undefined]> = [
    ["registrationAuthority", requiredText(values.registrationAuthority, 100, "등록관청")],
    ["realEstateLicenseNumber", licenseProblem(values.realEstateLicenseNumber)],
    ["requestedOfficeName", requiredText(values.requestedOfficeName, 100, "사무소명")],
    [
      "requestedRepresentativeName",
      requiredText(values.requestedRepresentativeName, 50, "대표자 이름"),
    ],
    ["requestedAddress", requiredText(values.requestedAddress, 300, "중개사무소 주소")],
  ];
  for (const [field, message] of checks) if (message) errors[field] = message;

  if (values.businessRegistrationNumber.replace(/\D/g, "").length !== 10) {
    errors.businessRegistrationNumber = "사업자등록번호 10자리를 입력해 주세요.";
  } else if (
    isBusinessNumberAsLicense(values.realEstateLicenseNumber, values.businessRegistrationNumber)
  ) {
    errors.realEstateLicenseNumber = LICENSE_IS_BUSINESS_NUMBER;
  }
  if (!isContactNumber(values.requestedRepresentativePhone)) {
    errors.requestedRepresentativePhone = "연락처는 숫자 7~15자리로 입력해 주세요.";
  }
  if (values.applicantRegistrationRelation.trim() === "") {
    errors.applicantRegistrationRelation = "신청자의 등록관계를 선택해 주세요.";
  }
  return errors;
}

export type LookupField = "registrationAuthority" | "realEstateLicenseNumber";

export function validateLookup(values: Record<LookupField, string>): FieldErrors<LookupField> {
  const errors: FieldErrors<LookupField> = {};
  const authority = requiredText(values.registrationAuthority, 100, "등록관청");
  const license = licenseProblem(values.realEstateLicenseNumber);
  if (authority) errors.registrationAuthority = authority;
  if (license) errors.realEstateLicenseNumber = license;
  return errors;
}

export const LICENSE_WITHOUT_DIGIT =
  "개설등록번호에는 숫자가 들어 있어야 합니다. 개설등록증에 적힌 번호를 그대로 입력해 주세요.";

/** 옛 등록증은 번호 모양이 지역마다 달라 정해진 자릿수로 막지 않는다. 숫자가 하나도 없는 값만 거른다. */
function licenseProblem(value: string): string | undefined {
  return (
    requiredText(value, 30, "개설등록번호") ??
    (/\d/.test(value) ? undefined : LICENSE_WITHOUT_DIGIT)
  );
}

export const LICENSE_IS_BUSINESS_NUMBER =
  "사업자등록번호와 같은 번호입니다. 중개사무소 개설등록증의 개설등록번호를 입력해 주세요.";

/** 개설등록번호 칸에 사업자등록번호를 그대로 옮겨 적은 경우. 하이픈 유무는 구분하지 않는다. */
export function isBusinessNumberAsLicense(license: string, businessNumber: string): boolean {
  return license.replace(/[\s-]/g, "") === businessNumber.replace(/\D/g, "");
}

export function validateEvidenceFile(file: File): string | null {
  const typeOk =
    EVIDENCE_MIME_PATTERN.test(file.type) || EVIDENCE_EXTENSION_PATTERN.test(file.name);
  if (!typeOk) return EVIDENCE_NOTICE_COPY.errors.format;
  if (file.size > EVIDENCE_MAX_BYTES)
    return `파일은 한 장당 ${EVIDENCE_MAX_LABEL} 이하여야 합니다.`;
  if (file.size === 0) return "비어 있는 파일입니다.";
  return null;
}

/** 한 요청에 모두 담을 수 없는 증빙인지 본다. */
export function exceedsEvidenceRequest(
  files: Partial<Record<EvidenceType, File | undefined>>,
): boolean {
  const total = Object.values(files).reduce((sum, file) => sum + (file?.size ?? 0), 0);
  return total > EVIDENCE_TOTAL_MAX_BYTES;
}

export function evidenceTotalProblem(
  files: Partial<Record<EvidenceType, File | undefined>>,
): string | null {
  return !DOCUMENT_PARTS_ENABLED && exceedsEvidenceRequest(files) ? EVIDENCE_TOTAL_ERROR : null;
}

export function requiredEvidenceTypes(entityType: EntityType) {
  return EVIDENCE_TYPES.filter((item) => entityType === "CORPORATION" || !item.corporationOnly);
}

export function missingEvidence(
  entityType: EntityType,
  files: Partial<Record<EvidenceType, File>>,
): EvidenceType[] {
  return requiredEvidenceTypes(entityType)
    .filter((item) => !files[item.type])
    .map((item) => item.type);
}

/**
 * 화면에는 대표와 직원 둘뿐이라 참여 요청·초대 수락·초대 요청에 자격 정보를 싣지 않는다.
 * 새 서버 계약은 역할과 자격번호·고용신고·교육 확인을 선택으로 받으므로 아무 것도 보내지 않는다.
 * (서버가 예전 계약을 요구하는 동안에는 이 화면을 배포하지 않는다. 확인하지 않은 값을 대신 채워 보내지 않는다.)
 */
export function membershipRequestBody(): Record<string, never> {
  return {};
}

export function membershipAcceptBody(): Record<string, never> {
  return {};
}

export function membershipInviteBody(email: string) {
  return { email };
}

export type RosterValues = {
  personName: string;
  legalQualification: string;
  employmentStartDate: string;
  confirmationSource: string;
};

export type RosterField = keyof RosterValues;

export function validateRoster(values: RosterValues): FieldErrors<RosterField> {
  const errors: FieldErrors<RosterField> = {};
  const name = requiredText(values.personName, 50, "이름");
  if (name) errors.personName = name;
  if (values.legalQualification !== "AGENT" && values.legalQualification !== "DEPUTY") {
    errors.legalQualification = "법적 신분을 선택해 주세요.";
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.employmentStartDate)) {
    errors.employmentStartDate = "업무개시일을 입력해 주세요.";
  }
  if (
    values.confirmationSource !== "REGISTRATION_DOC" &&
    values.confirmationSource !== "MANUAL_ENTRY"
  ) {
    errors.confirmationSource = "확인 출처를 선택해 주세요.";
  }
  return errors;
}

export function validateInvite(values: { email: string }): FieldErrors<"email"> {
  const errors: FieldErrors<"email"> = {};
  if (!EMAIL_PATTERN.test(values.email.trim())) {
    errors.email = "이메일 주소를 올바르게 입력해 주세요.";
  }
  return errors;
}

export function validateReason(value: string, label = "사유"): string | undefined {
  if (value.trim() === "") return `${objectParticle(label)} 입력해 주세요.`;
  if (countCodePoints(value.trim()) > 500) {
    return `${topicParticle(label)} 500자 이하로 입력해 주세요.`;
  }
  return undefined;
}

export function validateChangeRequest(
  changeType: string,
  values: Record<string, string>,
): FieldErrors<string> {
  const errors: FieldErrors<string> = {};
  const need = (key: string, label: string, max: number) => {
    const message = requiredText(values[key] ?? "", max, label);
    if (message) errors[key] = message;
  };
  if (changeType === "ADDRESS") {
    need("address", "새 주소", 300);
  } else if (changeType === "REPRESENTATIVE") {
    need("representativeName", "새 대표자 이름", 50);
    if (!isContactNumber(values.representativePhone ?? "")) {
      errors.representativePhone = "연락처는 숫자 7~15자리로 입력해 주세요.";
    }
  } else if (changeType === "REGISTRATION_INFO") {
    const keys = ["registrationAuthority", "realEstateLicenseNumber", "businessRegistrationNumber"];
    if (keys.every((key) => (values[key] ?? "").trim() === "")) {
      errors.registrationAuthority = "바꿀 항목을 한 가지 이상 입력해 주세요.";
    }
    const biz = values.businessRegistrationNumber ?? "";
    if (biz.trim() !== "" && biz.replace(/\D/g, "").length !== 10) {
      errors.businessRegistrationNumber = "사업자등록번호 10자리를 입력해 주세요.";
    }
  } else {
    errors.changeType = "변경 종류를 선택해 주세요.";
  }
  return errors;
}

/** 서버(OfficeInputRules.phone)와 같은 연락처 규칙: 숫자 7~15자리와 + ( ) - 공백, 30자 이하. */
export function isValidPhone(value: string): boolean {
  return isContactNumber(value);
}
