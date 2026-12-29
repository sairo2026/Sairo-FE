import { countCodePoints } from "@/shared/lib/format";

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 12;

export type PasswordStrength = "weak" | "fair" | "strong";

const COMMON_PASSWORDS = new Set([
  "12345678",
  "123456789",
  "1234567890",
  "11111111",
  "00000000",
  "password",
  "password1",
  "qwerty123",
  "qwertyuiop",
  "abcd1234",
  "asdf1234",
  "iloveyou",
]);

const WHITESPACE = /[\p{White_Space}\uFEFF\u001C-\u001F]/u;
const WHITESPACE_ONLY = /^[\p{White_Space}\uFEFF\u001C-\u001F]+$/u;

export function validatePasswordInput(value: string): string | null {
  const length = countCodePoints(value);
  if (length === 0 || WHITESPACE_ONLY.test(value)) return "비밀번호를 입력해 주세요.";
  if (WHITESPACE.test(value)) return "비밀번호에 공백을 사용할 수 없습니다.";
  if (length < PASSWORD_MIN) return `${PASSWORD_MIN}~${PASSWORD_MAX}자 이내로 설정해 주세요.`;
  if (length > PASSWORD_MAX) return `${PASSWORD_MIN}~${PASSWORD_MAX}자 이내로 설정해 주세요.`;
  if (COMMON_PASSWORDS.has(value.toLowerCase())) {
    return "안전성이 낮은 비밀번호입니다. 다른 비밀번호를 입력해 주세요.";
  }
  return null;
}

export function passwordStrength(value: string): PasswordStrength | null {
  if (validatePasswordInput(value)) return null;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) =>
    pattern.test(value),
  ).length;
  const length = countCodePoints(value);
  if (classes <= 1) return "weak";
  if (classes >= 3 && length >= 10) return "strong";
  return "fair";
}

export const PASSWORD_STRENGTH_LABEL: Record<PasswordStrength, string> = {
  weak: "약함",
  fair: "보통",
  strong: "강함",
};

export const PASSWORD_REQUIREMENTS =
  "8~12자로 입력해 주세요. 공백이나 흔한 비밀번호, 유출 이력이 있는 비밀번호는 사용할 수 없습니다. 영문 대소문자·숫자·특수문자 조합은 권장 사항입니다. 강도는 참고용이며 실제 사용 가능 여부는 서버에서 확인합니다.";

/** 쓸 수 없는 이유나 보완할 점이 있을 때만 알린다. 쓸 수 있는 비밀번호에 '보통'을 붙이면 되는지 안 되는지 헷갈린다. */
export function passwordFeedback(value: string): string | undefined {
  if (!value) return undefined;
  const strength = passwordStrength(value);
  if (!strength) return validatePasswordInput(value) ?? undefined;
  if (strength !== "weak") return undefined;
  return `강도 ${PASSWORD_STRENGTH_LABEL.weak} · 영문 대소문자·숫자·특수문자를 섞으면 더 안전합니다.`;
}
