"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError, ApiNetworkError } from "@/shared/api/api-error";
import { isApiCode } from "@/shared/lib/api-messages";
import { REQUIRED_CONSENT_COPY } from "../model/legal-copy";
import { buildConsentView, privacyConsentFields } from "../model/guest-link-consent";
import type {
  ConsentVariables,
  ConsentView,
  GuestLinkConsent,
  GuestLinkConsentAudience,
} from "../model/guest-link-consent";

export type RequiredConsent = {
  audience: GuestLinkConsentAudience;
  /** absent: 서버가 필수 동의를 받지 않는다(구 서버). blocked: 문구 대조 실패라 제출할 수 없다. */
  phase: "absent" | "ready" | "blocked";
  view: ConsentView | null;
  checked: boolean;
  setChecked: (checked: boolean) => void;
  /** 동의 문구를 준 조회가 최신인지(재조회 중이 아니고 성공 상태인지). 최신이 아니면 제출하지 않는다. */
  fresh: boolean;
  /** 최신 조회가 실패해 이전 응답만 남아 있는 상태. 박스가 다시 시도를 안내한다. */
  failed: boolean;
  /** 서버가 필수 동의를 요구했는데 재조회 응답에 동의 문구가 없는 상태. 문구를 받을 때까지 제출을 막고 박스가 안내한다. */
  demanded: boolean;
  /**
   * 제출이 막힌 이유(단일 출처). 박스는 이 값으로 사유 문구와 "다시 시도"를 정한다.
   * refreshing 재조회 중, failed 최신 조회 실패·응답 불일치, demanded 서버가 요구했는데 문구가 없음,
   * blocked 문구 대조 실패, unchecked 미체크. null이면 제출할 수 있다.
   */
  blockReason: "refreshing" | "failed" | "demanded" | "blocked" | "unchecked" | null;
  /**
   * 최신이고, absent이면 true, ready면 체크했을 때만 true, blocked면 false.
   * 재조회 중에는 캐시된 문구(또는 구 서버 응답의 "동의 없음")를 근거로 제출하지 않는다.
   */
  canSubmit: boolean;
  /** 동의가 필요한 저장·제출 본문에만 합친다. 제출할 수 없는 상태면 빈 객체다. */
  submitFields: ReturnType<typeof privacyConsentFields>;
  /** 문구 변경·동의 누락으로 거절된 뒤 박스가 알려 줄 문구. 다시 체크하면 지워진다. */
  notice?: string;
  /**
   * 저장·제출이 동의 때문에 거절됐을 때 부른다(`classifyConsentRejection` 참고).
   * 체크를 바로 풀고 최신 문구를 다시 받으며 안내를 띄운다. 동의 때문이 아닌 오류면 false를 돌려준다.
   * 동의 문구가 없는 구 서버(absent)의 고지 버전 변경은 박스가 없으므로 체크 해제와 재조회만 하고
   * false를 돌려줘 호출처가 기존 고지 변경 안내를 보이게 한다.
   */
  recoverFrom: (error: unknown) => boolean;
  /** recoverFrom이 이 오류를 안내까지 맡는지(박스가 안내한다). 호출처가 일반 오류 문구를 숨길 때 쓴다. */
  handles: (error: unknown) => boolean;
  /** 동의 문구를 다시 받는다. */
  retry: () => void;
};

export type ConsentSource = {
  /** 동의 문구를 준 조회가 최신인지. 기본은 true(조회 상태를 알 수 없는 호출처). */
  fresh?: boolean;
  failed?: boolean;
  refetch?: () => void;
};

/** 저장 직전에 동의 상태가 제출할 수 없는 상태(재조회 중·미체크)로 바뀌었을 때 던진다. 서버 요청은 보내지 않는다. */
export class ConsentNotReadyError extends Error {
  constructor() {
    super("consent-not-ready");
    this.name = "ConsentNotReadyError";
  }
}

/** 400 응답의 필드 오류가 privacyConsent(또는 그 하위)를 가리키는지. */
export function isPrivacyConsentFieldError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 400 &&
    (error.fieldErrors ?? []).some(
      (item) => item.field === "privacyConsent" || item.field?.startsWith("privacyConsent."),
    )
  );
}

/**
 * 필수 동의가 걸린 저장·제출이 거절된 이유의 단일 분류.
 * - versionChanged: 409 CONSENT_VERSION_CHANGED(동의 문구 버전이 바뀜)
 * - noticeChanged: 409 NOTICE_VERSION_CHANGED(BE는 동의 버전보다 고지 버전을 먼저 검사한다)
 * - required: 400 privacyConsent(.accepted) 필드 오류(동의 누락)
 * 셋 모두 체크를 풀고 입력은 남기며 링크 응답을 다시 받아 새 버전으로 다시 확인하게 한다.
 */
export type ConsentRejection = "versionChanged" | "noticeChanged" | "required";

export function classifyConsentRejection(error: unknown): ConsentRejection | null {
  if (isApiCode(error, "CONSENT_VERSION_CHANGED")) return "versionChanged";
  if (isApiCode(error, "NOTICE_VERSION_CHANGED")) return "noticeChanged";
  if (isPrivacyConsentFieldError(error)) return "required";
  return null;
}

/** 필수 동의(privacyConsent)를 본문에 실어 보낸 요청이 돌려받은 오류. 요청별 기록이라 겹친 요청끼리 섞이지 않는다. */
const ERRORS_FROM_CONSENT_REQUESTS = new WeakSet<object>();

/**
 * 필수 동의가 걸린 요청을 보낼 때 감싼다. 본문에 privacyConsent를 실제로 포함한 요청이 거절되면 그 오류에
 * 표시를 남겨, 거절이 늦게 도착해 현재 화면 상태(동의 없음)가 바뀌었더라도 "동의를 실어 보낸 요청"이었음을 안다.
 * 본문에 동의가 없던 요청(구 서버·미체크 호환)의 오류에는 표시하지 않는다.
 */
export async function trackConsentRequest<T>(body: object, send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if ("privacyConsent" in body && typeof error === "object" && error !== null) {
      ERRORS_FROM_CONSENT_REQUESTS.add(error);
    }
    throw error;
  }
}

/** 동의 때문에(문구·고지 변경, 동의 누락) 거절된 오류인지. 이 오류는 일반 오류 문구 대신 동의 박스가 안내한다. */
export function isConsentRejection(error: unknown): boolean {
  return classifyConsentRejection(error) !== null;
}

type QueryLike = {
  data: unknown;
  error: unknown;
  isSuccess: boolean;
  isFetching: boolean;
  isRefetchError: boolean;
  isPlaceholderData?: boolean;
};

/** 동의 문구를 준 조회가 최신인지와, 최신 조회가 실패해 이전 응답만 남았는지. */
export function queryFreshness(query: QueryLike): { fresh: boolean; failed: boolean } {
  return {
    fresh: query.isSuccess && !query.isFetching && !query.isPlaceholderData,
    failed: query.isRefetchError,
  };
}

/**
 * 재조회가 "일시적으로" 실패했을 때만(네트워크 끊김·시간 초과·429·5xx) 이미 받은 응답이 있으면 입력 중인 폼과
 * 이전 데이터를 유지한다. 그 밖의 모든 오류(401·403·404·410, 링크 만료·무효, 권한·연결 상실 등)는 허용 목록에
 * 없으므로 이전 데이터 표시를 멈추고 기존 오류·접근 불가 화면으로 보낸다(허용 목록 방식이라 새 오류 코드도 안전하다).
 */
export function keepsFormOnRefetchError(query: QueryLike): boolean {
  if (query.data === undefined || !query.isRefetchError) return false;
  const error = query.error;
  if (error instanceof ApiNetworkError) return true;
  return error instanceof ApiError && (error.status >= 500 || [408, 429].includes(error.status));
}

/**
 * 링크 응답의 `privacyNotice.consent`로 필수 동의 상태를 만든다. 서버가 문구 버전을 올리면(copyVersion이 바뀌면)
 * 체크는 자동으로 풀린다. 동의는 저장하지 않고 필수 동의를 받는 저장·제출마다 체크해야 한다.
 */
export function useRequiredConsent(
  audience: GuestLinkConsentAudience,
  consent: GuestLinkConsent | null | undefined,
  variables?: ConsentVariables,
  source: ConsentSource = {},
): RequiredConsent {
  const officeName = variables?.officeName;
  const officeContactPhone = variables?.officeContactPhone;
  const { fresh = true, failed = false, refetch } = source;
  const view = useMemo<ConsentView | null>(
    () =>
      consent ? buildConsentView(audience, consent, { officeName, officeContactPhone }) : null,
    [audience, consent, officeName, officeContactPhone],
  );
  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const [notice, setNotice] = useState<string>();
  // 서버가 한 번 필수 동의를 요구했으면(400·409) 되돌리지 않는다. 재조회가 성공해 유효한 동의 문구가 오고
  // 사용자가 그 문구를 새로 체크할 때만 풀린다(재조회 중에는 체크할 수 없다).
  const [demanded, setDemanded] = useState(false);
  // 체크는 사용자가 실제로 본 문구(변수를 채운 뒤의 체크 문구와 항목, 사무소명 포함)에 묶는다. 문구가 바뀌면 풀린다.
  const versionKey =
    consent && view?.ok
      ? JSON.stringify([
          consent.copyVersion,
          consent.contentHash,
          view.checkText,
          view.items.map((item) => item.text),
        ])
      : null;
  // 표시 문구가 바뀌면 이전 체크 이력까지 지운다(A -> B -> A로 돌아와도 예전 체크가 되살아나지 않는다).
  const [trackedKey, setTrackedKey] = useState(versionKey);
  if (trackedKey !== versionKey) {
    setTrackedKey(versionKey);
    setCheckedFor(null);
  }
  const checked = versionKey !== null && checkedFor === versionKey;
  const setChecked = useCallback(
    (next: boolean) => {
      if (!next) {
        setCheckedFor(null);
        return;
      }
      // 재조회 중이거나 최신이 아닌 상태에서는 체크하지 않는다. 최신 문구를 받은 뒤에만 체크가 요구 상태를 풀 수 있다.
      if (versionKey === null || !fresh) return;
      setCheckedFor(versionKey);
      setNotice(undefined);
      setDemanded(false);
    },
    [versionKey, fresh],
  );
  const refetchRef = useRef(refetch);
  useEffect(() => {
    refetchRef.current = refetch;
  }, [refetch]);
  const retry = useCallback(() => refetchRef.current?.(), []);
  const phase: RequiredConsent["phase"] = !consent ? "absent" : view?.ok ? "ready" : "blocked";
  const phaseRef = useRef(phase);
  // 거절 응답은 제출한 시점보다 늦게 오고 그 사이 조회 응답이 먼저 반영될 수 있다(동의 없음으로 바뀌는 혼합 배포 등).
  // 그래서 "지금" 상태만 보지 않고, 그 거절을 받은 요청이 본문에 동의를 실어 보냈는지(요청별 기록)도 함께 본다.
  const handles = useCallback((error: unknown) => {
    const kind = classifyConsentRejection(error);
    if (kind === null) return false;
    // 동의 문구가 없는 구 서버의 고지 변경만 박스 없이 기존 안내를 쓴다. 동의를 실어 보낸 적이 있으면 어떤 거절 코드든 박스가 맡는다.
    return !(
      kind === "noticeChanged" &&
      phaseRef.current === "absent" &&
      !(typeof error === "object" && error !== null && ERRORS_FROM_CONSENT_REQUESTS.has(error))
    );
  }, []);
  const recoverFrom = useCallback(
    (error: unknown) => {
      const kind = classifyConsentRejection(error);
      if (kind === null) return false;
      setCheckedFor(null);
      refetchRef.current?.();
      if (!handles(error)) return false;
      setDemanded(true);
      setNotice(
        kind === "required"
          ? REQUIRED_CONSENT_COPY.consentRequired
          : REQUIRED_CONSENT_COPY.consentChanged,
      );
      return true;
    },
    [handles],
  );
  const canSubmit = fresh && (phase === "absent" ? !demanded : phase === "ready" && checked);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  const blockReason: RequiredConsent["blockReason"] = canSubmit
    ? null
    : failed
      ? "failed"
      : !fresh
        ? "refreshing"
        : phase === "absent"
          ? "demanded"
          : phase === "blocked"
            ? "blocked"
            : "unchecked";
  return {
    audience,
    phase,
    view,
    checked,
    setChecked,
    fresh,
    failed,
    demanded: demanded && phase === "absent",
    blockReason,
    canSubmit,
    submitFields: canSubmit ? privacyConsentFields(view) : {},
    notice,
    recoverFrom,
    handles,
    retry,
  };
}

/** 승인자 화면 안의 저장·선택 단추가 같은 동의 상태를 쓰게 한다. 값이 없으면(대리 입력 등) 동의로 막지 않는다. */
export const RequiredConsentContext = createContext<RequiredConsent | null>(null);

export function useRequiredConsentGate(): RequiredConsent | null {
  return useContext(RequiredConsentContext);
}
