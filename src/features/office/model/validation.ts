import { countCodePoints } from "@/shared/lib/format";
import { UPLOAD_MAX_BYTES } from "@/shared/lib/upload-limit";
import { hasFinalConsonant, objectParticle, topicParticle } from "@/shared/lib/korean";

export { hasFinalConsonant, objectParticle, topicParticle };
import { EVIDENCE_TYPES } from "./labels";
import type { EvidenceType } from "./labels";

export type FieldErrors<K extends string> = Partial<Record<K, string>>;

import { isContactNumber } from "@/shared/lib/format";
import { EVIDENCE_NOTICE_COPY } from "./legal-copy";

export const EVIDENCE_MAX_BYTES = UPLOAD_MAX_BYTES;
/** 증빙은 한 요청에 모든 파일을 함께 보내므로 파일 한 장이 아니라 합계가 운영 요청 본문 한도를 넘지 않아야 한다. */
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
    ["realEstateLicenseNumber", requiredText(values.realEstateLicenseNumber, 30, "개설등록번호")],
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
  const license = requiredText(values.realEstateLicenseNumber, 30, "개설등록번호");
  if (authority) errors.registrationAuthority = authority;
  if (license) errors.realEstateLicenseNumber = license;
  return errors;
}

export function validateEvidenceFile(file: File): string | null {
  const typeOk =
    EVIDENCE_MIME_PATTERN.test(file.type) || EVIDENCE_EXTENSION_PATTERN.test(file.name);
  if (!typeOk) return EVIDENCE_NOTICE_COPY.errors.format;
  if (file.size > EVIDENCE_MAX_BYTES) return "파일은 한 장당 4MB 이하여야 합니다.";
  if (file.size === 0) return "비어 있는 파일입니다.";
  return null;
}

export function evidenceTotalProblem(
  files: Partial<Record<EvidenceType, File | undefined>>,
): string | null {
  const total = Object.values(files).reduce((sum, file) => sum + (file?.size ?? 0), 0);
  return total > EVIDENCE_TOTAL_MAX_BYTES ? EVIDENCE_TOTAL_ERROR : null;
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

export type MembershipRole = "AGENT" | "DEPUTY";

export const QUALIFICATION_NUMBER_MAX_LENGTH = 30;

/** 한글(완성형 가-힣)·영문·숫자로 시작하고 -, ., /, 공백을 쓸 수 있다. 서버 규칙과 같다(자모·한자는 불가). */
const QUALIFICATION_NUMBER_PATTERN = /^[0-9A-Za-z가-힣][0-9A-Za-z가-힣\-./ ]*$/;

/**
 * 서버는 NFC 정규화를 하지 않으므로 분해형 한글(macOS 등에서 자모로 나열된 입력)을 보내기 전에 NFC로 합치고 앞뒤 공백을 지운다.
 * 길이는 UTF-16 기준(JS와 서버가 같다).
 */
export function normalizeQualificationNumber(value: string): string {
  return value.normalize("NFC").trim();
}

export const QUALIFICATION_NUMBER_HINT = `한글(완성형)·영문·숫자로 시작하고 -, ., /, 공백을 쓸 수 있습니다. 최대 ${QUALIFICATION_NUMBER_MAX_LENGTH}자`;

/** 자격증 번호 한 칸의 공통 검사. 가입 신청·초대 수락·자격 구분 변경(승격)이 같이 쓴다. */
export function validateQualificationNumber(value: string): string | undefined {
  const number = normalizeQualificationNumber(value);
  if (number === "") return "자격증 번호를 입력해 주세요.";
  if (number.length > QUALIFICATION_NUMBER_MAX_LENGTH) {
    return `자격증 번호는 ${QUALIFICATION_NUMBER_MAX_LENGTH}자 이하로 입력해 주세요.`;
  }
  if (!QUALIFICATION_NUMBER_PATTERN.test(number)) {
    return `자격증 번호 형식이 올바르지 않습니다. ${QUALIFICATION_NUMBER_HINT}.`;
  }
  return undefined;
}

export const LICENSE_CHOICE_REQUIRED = "공인중개사 자격증 보유 여부를 선택해 주세요.";

export type QualificationValues = {
  role: MembershipRole;
  qualificationNumber: string;
  employmentReportConfirmed: boolean;
  trainingConfirmed: boolean;
};

export type QualificationField =
  "qualificationNumber" | "employmentReportConfirmed" | "trainingConfirmed";

export function validateQualification(
  values: QualificationValues,
): FieldErrors<QualificationField> {
  const errors: FieldErrors<QualificationField> = {};
  if (values.role === "AGENT") {
    const problem = validateQualificationNumber(values.qualificationNumber);
    if (problem) errors.qualificationNumber = problem;
  }
  if (!values.employmentReportConfirmed) {
    errors.employmentReportConfirmed = "고용신고 확인에 체크해 주세요.";
  }
  if (!values.trainingConfirmed) {
    errors.trainingConfirmed =
      values.role === "AGENT"
        ? "필요 교육 이수 확인에 체크해 주세요."
        : "직무교육 이수 확인에 체크해 주세요.";
  }
  return errors;
}

export function qualificationBody(values: QualificationValues) {
  return {
    ...(values.role === "AGENT"
      ? { qualificationNumber: normalizeQualificationNumber(values.qualificationNumber) }
      : {}),
    employmentReportConfirmed: values.employmentReportConfirmed,
    trainingConfirmed: values.trainingConfirmed,
  };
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
