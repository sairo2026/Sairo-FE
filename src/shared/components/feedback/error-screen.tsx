"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { ErrorScreenKind } from "@/shared/api/error-kind";
import { ApiError } from "@/shared/api/api-error";
import { Button } from "@/shared/components/ui/button";
import { describeWait, useCountdownState } from "./wait-button";
import { WORK_HOME_PATH } from "@/shared/lib/app-paths";
import { ERROR_CODE_COPY } from "@/shared/lib/error-copy";
import { useOptionalOfficeAccess } from "@/shared/session/office-access-context";
import { useErrorAudience } from "./error-audience";
import { ErrorReference } from "./error-reference";
import type { ErrorAudience } from "./error-audience";

type ScreenCopy = { title: string; description: string; isAlert: boolean };

export const ERROR_SCREEN_COPY: Record<ErrorScreenKind, ScreenCopy> = {
  unauthenticated: {
    title: "로그인이 필요합니다",
    description: "로그인한 뒤 다시 시도해 주세요.",
    isAlert: false,
  },
  forbidden: {
    title: "접근 권한이 없습니다",
    description: "이 화면을 볼 수 있는 권한이 없습니다. 사무소 대표에게 권한을 문의해 주세요.",
    isAlert: false,
  },
  "not-found": {
    title: "페이지를 찾을 수 없습니다",
    description: "주소가 바뀌었거나 삭제되었거나 볼 수 없는 항목입니다.",
    isAlert: false,
  },
  "rate-limited": {
    title: "요청이 너무 많습니다",
    description: "잠시 기다린 뒤 다시 시도해 주세요.",
    isAlert: true,
  },
  server: {
    title: "문제가 발생했습니다",
    description:
      "서버에서 요청을 처리하지 못했습니다. 원인은 아직 확인되지 않았습니다. 잠시 뒤 다시 시도해 주세요. 저장하던 내용이 있었다면 저장되었는지 확인한 뒤 다시 시도해 주세요.",
    isAlert: true,
  },
  unavailable: {
    title: "서비스가 일시적으로 응답하지 못하고 있습니다",
    description:
      "원인은 아직 확인되지 않았습니다. 잠시 뒤 다시 시도해 주세요. 저장하던 내용이 있었다면 저장되었는지 확인한 뒤 다시 시도해 주세요.",
    isAlert: true,
  },
  rejected: {
    title: "요청을 처리할 수 없습니다",
    description:
      "입력한 내용이나 현재 상태 때문에 요청이 처리되지 않았습니다. 내용이나 상태를 확인한 뒤 다시 진행해 주세요. 계속되면 오류 참조번호와 함께 문의해 주세요.",
    isAlert: true,
  },
  network: {
    title: "서버에 연결하지 못했습니다",
    description:
      "인터넷 연결이나 서버 상태 때문일 수 있습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요. 저장하던 내용이 있었다면 저장되었는지 확인해 주세요.",
    isAlert: true,
  },
  timeout: {
    title: "응답이 늦어지고 있습니다",
    description:
      "요청이 오래 걸리고 있습니다. 같은 요청이 이미 처리되었을 수 있으니 목록을 확인한 뒤 다시 시도해 주세요.",
    isAlert: true,
  },
};

type AudienceCopy = Partial<Record<ErrorScreenKind, Partial<ScreenCopy>>>;

const OWNER_COPY: AudienceCopy = {
  forbidden: {
    description:
      "이 화면을 볼 수 있는 권한이 없습니다. 사무소 인증 상태와 구독 상태를 확인해 주세요.",
  },
};

const AUDIENCE_COPY: Record<ErrorAudience, AudienceCopy> = {
  office: {},
  ops: {
    unauthenticated: { description: "운영자 로그인을 한 뒤 다시 시도해 주세요." },
    forbidden: {
      description:
        "이 화면을 볼 수 있는 운영 역할이 아닙니다. 역할 변경은 보안관리자에게 요청해 주세요.",
    },
  },
  guest: {
    unauthenticated: {
      title: "다시 확인이 필요합니다",
      description: "확인 시간이 지났습니다. 받은 링크를 다시 열어 주세요.",
    },
    forbidden: {
      description: "이 링크로는 볼 수 없는 화면입니다. 링크를 보낸 중개사무소에 문의해 주세요.",
    },
    "not-found": {
      description:
        "주소가 바뀌었거나 더 이상 볼 수 없는 항목입니다. 받은 링크를 다시 확인해 주세요.",
    },
    rejected: {
      description:
        "받은 링크의 상태 때문에 요청이 처리되지 않았습니다. 링크를 다시 열어 보시고, 계속되면 링크를 보낸 중개사무소에 오류 참조번호와 함께 문의해 주세요.",
    },
  },
};

const AUDIENCE_LINKS: Record<
  ErrorAudience,
  {
    login: { href: string; label: string } | null;
    home: { href: string; label: string } | null;
    support: { href: string; label: string } | null;
  }
> = {
  office: {
    login: { href: "/login", label: "로그인하기" },
    home: { href: WORK_HOME_PATH, label: "홈으로" },
    support: { href: "/support", label: "고객지원 문의" },
  },
  ops: {
    login: { href: "/ops/login", label: "운영자 로그인" },
    home: { href: "/ops", label: "운영 홈으로" },
    support: null,
  },
  guest: { login: null, home: null, support: null },
};

export function resolveErrorCopy(
  kind: ErrorScreenKind,
  audience: ErrorAudience,
  isOwner: boolean,
): ScreenCopy {
  const override =
    audience === "office" && isOwner ? OWNER_COPY[kind] : AUDIENCE_COPY[audience][kind];
  return { ...ERROR_SCREEN_COPY[kind], ...override };
}

export type ErrorScreenProps = {
  kind: ErrorScreenKind;
  title?: string;
  description?: string;
  /** 서버 오류 객체. 있으면 오류 참조번호·대기 시간·재시도 가능 여부를 여기서 읽는다(따로 준 값이 우선). */
  error?: unknown;
  /** 문의할 때 알려 주는 오류 참조번호. */
  traceId?: string;
  /** 429·503에서 다시 시도할 수 있을 때까지의 초. */
  retryAfterSeconds?: number;
  /** 대기 시간을 합산할 여러 조회의 오류. 주면 각 오류의 (처음 본 시각 + Retry-After) 중 가장 늦은 시각까지 기다린다. */
  waitErrors?: readonly unknown[];
  /** 서버가 같은 요청을 다시 보내도 소용없다고 알려 준 경우 false. 없으면 알 수 없음. */
  retryable?: boolean;
  onRetry?: () => void;
  actions?: ReactNode;
};

/** 정해진 초가 지나기 전에는 다시 시도 버튼을 막고 남은 시간을 알린다. */
function RetryAction({
  seconds,
  error,
  onRetry,
}: {
  seconds: number;
  error?: unknown;
  onRetry: () => void;
}) {
  const { remaining, initial } = useCountdownState(seconds, error);
  return (
    <>
      {remaining > 0 ? (
        <p className="w-full text-caption font-semibold text-primary" aria-hidden="true">
          {remaining}초 뒤에 다시 시도할 수 있습니다.
        </p>
      ) : null}
      <Button variant="submit" isSoftDisabled={remaining > 0} onClick={onRetry}>
        다시 시도
      </Button>
      {seconds > 0 ? (
        <span role="status" className="sr-only">
          {remaining > 0
            ? `다시 시도 버튼이 잠겨 있습니다. 예상 대기 시간은 ${describeWait(initial)}입니다.`
            : "이제 다시 시도할 수 있습니다."}
        </span>
      ) : null}
    </>
  );
}

/** 없는 화면, 권한 없음, 로그인 필요는 같은 요청을 다시 보내도 결과가 같아 다시 시도를 보이지 않는다. */
function isRetryable(kind: ErrorScreenKind): boolean {
  return (
    kind !== "not-found" &&
    kind !== "forbidden" &&
    kind !== "unauthenticated" &&
    kind !== "rejected"
  );
}

const SUPPORT_LINK_KINDS: ReadonlySet<ErrorScreenKind> = new Set([
  "server",
  "unavailable",
  "rejected",
  "network",
  "timeout",
]);

export function ErrorScreen({
  kind,
  title,
  description,
  error,
  traceId: traceIdProp,
  retryAfterSeconds: retryAfterProp,
  retryable: retryableProp,
  waitErrors,
  onRetry,
  actions,
}: ErrorScreenProps) {
  const apiError = error instanceof ApiError ? error : undefined;
  const traceId = traceIdProp ?? apiError?.traceId;
  const retryAfterSeconds = retryAfterProp ?? apiError?.retryAfterSeconds;
  const retryable = retryableProp ?? apiError?.retryable;
  const audience = useErrorAudience();
  const officeAccess = useOptionalOfficeAccess();
  const copy = resolveErrorCopy(kind, audience, officeAccess?.role === "OWNER");
  const links = AUDIENCE_LINKS[audience];
  // 역할이 아니라 사무소가 정한 업무 범위 때문에 막힌 화면은 그 이유를 알린다.
  const codeDescription =
    apiError?.code === "RECORD_SCOPE_RESTRICTED"
      ? ERROR_CODE_COPY.RECORD_SCOPE_RESTRICTED
      : undefined;
  // 호출부가 대기 시간을 직접 넘기면(여러 조회 중 다시 보낼 조회의 최대값 등) 화면 종류와 상관없이 따른다.
  // 502·504처럼 화면 종류가 달라도 서버가 대기 시간을 알려 줬다면 그 시간만큼 기다린 뒤 다시 시도하게 한다.
  const waitSeconds = retryAfterProp !== undefined ? retryAfterProp : (retryAfterSeconds ?? 0);

  return (
    <section
      role={copy.isAlert ? "alert" : undefined}
      aria-labelledby="error-screen-title"
      className="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-4 py-16 text-center"
    >
      <h1 id="error-screen-title" className="text-h1 font-bold text-ink">
        {title ?? copy.title}
      </h1>
      <p className="text-body text-ink-2">{description ?? codeDescription ?? copy.description}</p>
      <ErrorReference traceId={traceId} />
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        {onRetry && (isRetryable(kind) || retryable === true) && retryable !== false ? (
          <RetryAction seconds={waitSeconds} error={waitErrors ?? error} onRetry={onRetry} />
        ) : null}
        {kind === "unauthenticated" && links.login ? (
          <Link
            href={links.login.href}
            className="inline-flex h-12 items-center rounded-control bg-primary px-10 font-bold text-white hover:bg-primary-hover"
          >
            {links.login.label}
          </Link>
        ) : null}
        {(kind === "forbidden" ||
          kind === "not-found" ||
          kind === "server" ||
          kind === "unavailable" ||
          kind === "rejected") &&
        links.home ? (
          <Link
            href={links.home.href}
            className="inline-flex h-12 items-center rounded-control border border-line px-10 font-medium text-ink-2 clickable-control"
          >
            {links.home.label}
          </Link>
        ) : null}
        {SUPPORT_LINK_KINDS.has(kind) && links.support && officeAccess ? (
          <Link
            href={links.support.href}
            className="inline-flex h-12 items-center rounded-control border border-line px-10 font-medium text-ink-2 clickable-control"
          >
            {links.support.label}
          </Link>
        ) : null}
        {actions}
      </div>
    </section>
  );
}
