import { isIncompleteCopy, unresolvedPlaceholders } from "@/shared/legal/placeholders";
import { formatSeoulDate } from "@/shared/lib/format";
import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import { requiredPurposes } from "./consent-model";
import { fillDocumentPlaceholders } from "./document-placeholders";

const COMPANY_NAME_TOKEN = "운영사 상호";

type CurrentDocuments = NonNullable<SubprocessingStatus["current"]>;

/** 화면에 그리는 문서 한 건. 동의 가능 여부도 이 값으로 판단해 보이는 내용과 검사한 내용이 갈라지지 않게 한다. */
export type ShownDocument = {
  version: string;
  /** 읽을 수 없으면 null이다. */
  effectiveDate: string | null;
  text: string;
};

function shownDocument(
  version: string,
  body: string,
  effectiveAt: string | null | undefined,
  businessName: string | null | undefined,
): ShownDocument {
  // 날짜를 읽지 못해 "-"가 나오면 날짜를 지어내지 않는다.
  const formatted = effectiveAt ? formatSeoulDate(effectiveAt) : "-";
  const effectiveDate = formatted === "-" ? null : formatted;
  return {
    version,
    effectiveDate,
    text: fillDocumentPlaceholders(body, { version, effectiveDate, businessName }),
  };
}

export function shownDocuments(
  current: CurrentDocuments,
  businessName?: string | null,
): { notice: ShownDocument; providerList: ShownDocument } {
  return {
    notice: shownDocument(
      current.noticeVersion,
      current.noticeBody,
      current.noticeEffectiveAt,
      businessName,
    ),
    providerList: shownDocument(
      current.providerListVersion,
      current.providerListBody,
      current.providerListEffectiveAt,
      businessName,
    ),
  };
}

/** 목적 코드가 비었거나 겹치면 한 번 체크한 것이 다른 항목의 동의로도 처리될 수 있다. */
function hasAmbiguousCodes(status: SubprocessingStatus): boolean {
  const codes = status.purposes.map((purpose) => purpose.purposeCode.trim());
  return codes.some((code) => code === "") || new Set(codes).size !== codes.length;
}

/** 제목으로 쓰인 `#`은 빼고, 채우지 않은 자리로 남은 `###`이 있는지 본다. */
function hasBlankMark(text: string): boolean {
  return /#{3,}/.test(text.replace(/^[ \t]*#{1,6}[ \t]+(?=[^\s#])/gm, ""));
}

/**
 * 동의를 받을 수 없는 이유.
 * - NOT_OPEN: 서버가 동의를 받지 않거나 기준 문서가 없다.
 * - INCOMPLETE: 본문·버전·시행 날짜·동의 문구가 비었거나 채우지 않은 자리가 남았거나, 항목 코드가 비었거나 겹친다.
 *   체크 문구에는 화면이 값을 채워 넣지 않으므로 운영사 상호 자리가 남아도 회사 정보를 다시 받아서 풀리지 않는다.
 * - COMPANY_INFO: 본문에 넣을 운영사 상호를 아직 받지 못했다. 다시 받으면 풀린다.
 */
export type ConsentBlock = "NOT_OPEN" | "INCOMPLETE" | "COMPANY_INFO";

export function consentBlock(
  status: SubprocessingStatus,
  businessName?: string | null,
): ConsentBlock | null {
  if (!status.open || !status.current) return "NOT_OPEN";
  const { notice, providerList } = shownDocuments(status.current, businessName);
  const documents = [notice, providerList];
  const tokens = documents.flatMap((item) => unresolvedPlaceholders(item.text));
  const isIncomplete =
    requiredPurposes(status).length === 0 ||
    hasAmbiguousCodes(status) ||
    status.copy.version.trim() === "" ||
    status.purposes.some((purpose) => isIncompleteCopy(purpose.label)) ||
    documents.some((item) => hasBlankMark(item.text)) ||
    documents.some(
      (item) =>
        item.version.trim() === "" || item.text.trim() === "" || item.effectiveDate === null,
    ) ||
    tokens.some((name) => name !== COMPANY_NAME_TOKEN);
  if (isIncomplete) return "INCOMPLETE";
  return tokens.length > 0 ? "COMPANY_INFO" : null;
}

/** 사용자가 보고 고른 내용의 지문. 버전이 같아도 본문이나 문구가 바뀌면 달라져 이전 선택을 쓰지 않게 한다. */
export function shownContentKey(status: SubprocessingStatus, businessName?: string | null): string {
  return JSON.stringify([
    status.current ? shownDocuments(status.current, businessName) : null,
    status.copy.version,
    status.purposes.map((purpose) => [purpose.purposeCode, purpose.requirement, purpose.label]),
  ]);
}
