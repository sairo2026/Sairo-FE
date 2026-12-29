"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { TextField } from "@/shared/components/ui/text-field";
import {
  KAKAO_LINK_START_PATH,
  ensureStepUp,
  fetchMe,
  linkEmailLoginMethod,
  linkKakaoLoginMethod,
  sendLoginMethodEmailVerification,
  unlinkLoginMethod,
  verifyLoginMethodEmail,
} from "../api/account.api";
import { useCountdown } from "../hooks/use-countdown";
import { describeEmailLinkFailure, useEmailLinkStatus } from "../hooks/use-email-link-status";
import {
  ACCOUNT_MERGE_COPY,
  canMergeUnusedAccount,
  rememberKakaoMergeConsent,
  takeKakaoMergeConsent,
} from "../model/account-merge";
import { WITHDRAWAL_COPY } from "../model/withdrawal-copy";
import { describeAuthError } from "@/shared/lib/api-messages";
import {
  PASSWORD_REQUIREMENTS,
  passwordFeedback,
  validatePasswordInput,
} from "../model/password-policy";
import { AuthFrame, FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const meQueryKey = ["auth", "me"] as const;

type MethodKey = "email" | "kakao";

/** 서버가 합칠 수 있다고 알려 준 때만 묻는다. 닫은 계정은 되돌릴 수 없어 두 번 누름을 막는다. */
function MergeAccountDialog({
  isOpen,
  isPending,
  onConfirm,
  onCancel,
}: {
  isOpen: boolean;
  isPending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      isOpen={isOpen}
      title={ACCOUNT_MERGE_COPY.title}
      message={ACCOUNT_MERGE_COPY.message}
      confirmLabel={ACCOUNT_MERGE_COPY.confirm}
      cancelLabel={ACCOUNT_MERGE_COPY.cancel}
      isPending={isPending}
      guardConfirm
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

export function LoginMethodsScreen() {
  const queryClient = useQueryClient();
  const meQuery = useQuery({ queryKey: meQueryKey, queryFn: fetchMe });
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string>();
  const [isLinkSent, setIsLinkSent] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const [pendingUnlink, setPendingUnlink] = useState<MethodKey | null>(null);
  const [isKakaoBusy, setIsKakaoBusy] = useState(false);
  const resend = useCountdown();
  const [statusTicket, setStatusTicket] = useState<string>();
  const linkStatus = useEmailLinkStatus(statusTicket);
  const [isMergeOffered, setIsMergeOffered] = useState(false);

  const sendMutation = useMutation({
    mutationFn: (request: Parameters<typeof sendLoginMethodEmailVerification>[0]) =>
      sendLoginMethodEmailVerification(request),
    onSuccess: (result) => {
      setIsMergeOffered(false);
      setIsLinkSent(true);
      setStatusTicket(result.statusTicket);
      resend.start(result.resendAfterSeconds);
    },
    onError: (caught) => {
      setIsMergeOffered(canMergeUnusedAccount(caught));
      if (caught instanceof ApiError && caught.status === 429 && caught.retryAfterSeconds) {
        resend.start(caught.retryAfterSeconds);
      }
      setEmailError(
        describeAuthError(caught, "인증 링크를 보내지 못했습니다. 다시 시도해 주세요."),
      );
    },
  });

  const unlinkMutation = useMutation({
    mutationFn: unlinkLoginMethod,
    onSuccess: async () => {
      setPendingUnlink(null);
      setMessage("로그인 방식을 해제했습니다.");
      await queryClient.invalidateQueries({ queryKey: meQueryKey });
    },
    onError: (caught) => {
      setPendingUnlink(null);
      setError(describeAuthError(caught, "해제하지 못했습니다. 잠시 뒤에 다시 시도해 주세요."));
    },
  });

  if (meQuery.isPending) return <PageSkeleton label="로그인 방식을 불러오는 중입니다." />;
  if (meQuery.isError) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(meQuery.error)}
        error={meQuery.error}

        onRetry={() => void meQuery.refetch()}
      />
    );
  }

  const me = meQuery.data;
  const hasEmail = me.loginMethods.includes("EMAIL");
  const hasKakao = me.loginMethods.includes("KAKAO");
  const isOnlyMethod = me.loginMethods.length <= 1;

  function sendLink() {
    if (!EMAIL_PATTERN.test(email.trim())) {
      setEmailError("이메일 주소를 올바르게 입력해 주세요.");
      return;
    }
    setEmailError(undefined);
    setError(undefined);
    sendMutation.mutate({ email: email.trim() });
  }

  async function startKakaoLink() {
    setError(undefined);
    setIsKakaoBusy(true);
    try {
      if (await ensureStepUp()) window.location.assign(KAKAO_LINK_START_PATH);
    } catch (caught) {
      setError(describeAuthError(caught, "카카오 연결을 시작하지 못했습니다. 다시 시도해 주세요."));
    } finally {
      setIsKakaoBusy(false);
    }
  }

  return (
    <AuthFrame
      title="로그인 방식"
      description="연결한 로그인 방식으로 같은 계정에 들어올 수 있습니다. 연결과 해제는 본인 확인을 한 번 더 합니다."
    >
      <div className="flex flex-col gap-6">
        {message ? <FormNotice>{message}</FormNotice> : null}
        {error ? <FormAlert>{error}</FormAlert> : null}

        <section className="flex flex-col gap-3 rounded-control bg-surface p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-body font-semibold text-ink">이메일 로그인</h2>
              <p className="text-caption text-ink-2">
                {hasEmail ? (me.email ?? "연결됨") : "연결되지 않았습니다."}
              </p>
            </div>
            {hasEmail ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={isOnlyMethod}
                onClick={() => setPendingUnlink("email")}
              >
                해제
              </Button>
            ) : null}
          </div>
          {!hasEmail ? (
            <>
              <TextField
                label="연결할 이메일"
                value={email}
                onValueChange={(next) => {
                  setEmail(next);
                  setEmailError(undefined);
                  setStatusTicket(undefined);
                }}
                inputMode="email"
                autoComplete="email"
                placeholder="email@email.com"
                actionLabel={isLinkSent ? "재발송" : "인증 링크 받기"}
                onAction={sendLink}
                isActionDisabled={sendMutation.isPending || resend.remaining > 0}
                error={linkStatus.isVerified ? undefined : emailError}
                statusText={
                  linkStatus.notice
                    ? linkStatus.notice
                    : isLinkSent
                      ? "인증 링크를 보냈습니다. 메일의 링크를 열어 비밀번호를 설정하면 연결됩니다."
                      : undefined
                }
                hint="링크는 30분 동안 한 번만 사용할 수 있습니다."
              />
            </>
          ) : null}
        </section>

        <section className="flex flex-col gap-3 rounded-control bg-surface p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-body font-semibold text-ink">카카오 로그인</h2>
              <p className="text-caption text-ink-2">
                {hasKakao ? "연결됨" : "연결되지 않았습니다."}
              </p>
            </div>
            {hasKakao ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={isOnlyMethod}
                onClick={() => setPendingUnlink("kakao")}
              >
                해제
              </Button>
            ) : (
              <Button
                variant="outlined"
                size="sm"
                isLoading={isKakaoBusy}
                onClick={() => void startKakaoLink()}
              >
                카카오 연결
              </Button>
            )}
          </div>
        </section>

        {isOnlyMethod ? (
          <p className="text-caption text-ink-2">
            로그인 방식이 하나뿐이라 해제할 수 없습니다. 다른 방식을 먼저 연결해 주세요.
          </p>
        ) : null}
      </div>
      <p className="mt-4 text-caption text-ink-2">{WITHDRAWAL_COPY.kakaoUnlinkNotice}</p>
      <ConfirmDialog
        isOpen={pendingUnlink !== null}
        title="로그인 방식을 해제하시겠습니까"
        message={
          pendingUnlink === "kakao"
            ? WITHDRAWAL_COPY.kakaoUnlinkConfirm
            : "이메일과 비밀번호로는 더 이상 로그인할 수 없습니다."
        }
        confirmLabel="해제"
        isPending={unlinkMutation.isPending}
        onConfirm={() => pendingUnlink && unlinkMutation.mutate(pendingUnlink)}
        onCancel={() => setPendingUnlink(null)}
      />
      <MergeAccountDialog
        isOpen={isMergeOffered}
        isPending={sendMutation.isPending}
        onConfirm={() => {
          setEmailError(undefined);
          sendMutation.mutate({ email: email.trim(), mergeUnusedAccount: true });
        }}
        onCancel={() => setIsMergeOffered(false)}
      />
    </AuthFrame>
  );
}

export function LoginMethodEmailVerify({ token }: { token: string | null }) {
  const [ticket, setTicket] = useState<string | null>(null);
  const [status, setStatus] = useState<"verifying" | "ready" | "failed" | "done">(
    token ? "verifying" : "failed",
  );
  const [failMessage, setFailMessage] = useState<string>(
    "인증 링크가 올바르지 않습니다. 설정에서 새 링크를 받아 주세요.",
  );
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [passwordError, setPasswordError] = useState<string>();
  const [confirmError, setConfirmError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);
  const [isMergeOffered, setIsMergeOffered] = useState(false);
  const [linkedEmail, setLinkedEmail] = useState<string>();
  const verified = useRef<string | null>(null);

  useEffect(() => {
    if (!token || verified.current === token) return;
    verified.current = token;
    window.history.replaceState(null, "", "/settings/login-methods/verify-email");
    verifyLoginMethodEmail(token)
      .then((result) => {
        setTicket(result.verifiedEmailTicket);
        setLinkedEmail(result.verifiedEmail);
        setStatus("ready");
      })
      .catch(async (caught: unknown) => {
        const failure = await describeEmailLinkFailure(
          caught,
          token,
          "인증 링크를 확인하지 못했습니다. 설정에서 새 링크를 받아 주세요.",
        );
        if (verified.current !== token) return;
        setFailMessage(failure);
        setStatus("failed");
      });
  }, [token]);

  if (status === "verifying") return <PageSkeleton label="이메일 인증을 확인하는 중입니다." />;
  if (status === "failed") {
    return (
      <AuthFrame title="인증 링크를 사용할 수 없습니다" width="sm">
        <div className="flex flex-col gap-4">
          <FormAlert>{failMessage}</FormAlert>
          <Link
            href="/settings/login-methods"
            className="text-caption font-semibold text-primary hover:underline"
          >
            로그인 방식으로 돌아가기
          </Link>
        </div>
      </AuthFrame>
    );
  }
  if (status === "done") {
    return (
      <AuthFrame title="이메일 로그인을 연결했습니다" width="sm">
        <Link
          href="/settings/login-methods"
          className="text-caption font-semibold text-primary hover:underline"
        >
          로그인 방식으로 돌아가기
        </Link>
      </AuthFrame>
    );
  }

  async function submit(mergeUnusedAccount = false) {
    const problem = validatePasswordInput(password);
    setPasswordError(problem ?? undefined);
    const mismatch = password !== confirm ? "비밀번호가 일치하지 않습니다." : undefined;
    setConfirmError(mismatch);
    if (problem || mismatch || !ticket) return;
    setIsBusy(true);
    setFormError(undefined);
    try {
      await linkEmailLoginMethod({
        verifiedEmailTicket: ticket,
        password,
        ...(mergeUnusedAccount ? { mergeUnusedAccount: true as const } : {}),
      });
      setStatus("done");
    } catch (caught) {
      // 다시 물을 때만 창을 열어 둔다. 다른 오류는 창을 닫고 양식에 보인다.
      setIsMergeOffered(!mergeUnusedAccount && canMergeUnusedAccount(caught));
      if (
        caught instanceof ApiError &&
        (caught.code === "TOKEN_EXPIRED" || caught.code === "TOKEN_INVALID")
      ) {
        setFailMessage("인증 시간이 지났습니다. 설정에서 새 링크를 받아 주세요.");
        setStatus("failed");
        return;
      }
      setFormError(describeAuthError(caught, "연결하지 못했습니다. 잠시 뒤에 다시 시도해 주세요."));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <AuthFrame
      title="이메일 로그인 비밀번호 설정"
      description={
        linkedEmail
          ? `${linkedEmail} 인증을 마쳤습니다. 이 이메일로 로그인할 때 쓸 비밀번호를 정해 주세요.`
          : "이메일 인증을 마쳤습니다. 이 이메일로 로그인할 때 쓸 비밀번호를 정해 주세요."
      }
      width="sm"
    >
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <TextField
          label="비밀번호"
          kind="password"
          value={password}
          onValueChange={(next) => {
            setPassword(next);
            setPasswordError(undefined);
          }}
          autoComplete="new-password"
          error={passwordError}
          statusText={passwordError ? undefined : passwordFeedback(password)}
          hint="8자 이상 12자 이하"
        />
        <p className="text-caption text-ink-2">{PASSWORD_REQUIREMENTS}</p>
        <TextField
          label="비밀번호 확인"
          kind="password"
          value={confirm}
          onValueChange={(next) => {
            setConfirm(next);
            setConfirmError(undefined);
          }}
          autoComplete="new-password"
          error={confirmError}
        />
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        <Button type="submit" fullWidth isLoading={isBusy}>
          연결하기
        </Button>
      </form>
      <MergeAccountDialog
        isOpen={isMergeOffered}
        isPending={isBusy}
        onConfirm={() => void submit(true)}
        onCancel={() => setIsMergeOffered(false)}
      />
    </AuthFrame>
  );
}

export function KakaoLinkCallback({
  code,
  state,
  hasError,
}: {
  code: string | null;
  state: string | null;
  hasError: boolean;
}) {
  const [status, setStatus] = useState<"working" | "done" | "failed">(
    code && state && !hasError ? "working" : "failed",
  );
  const [message, setMessage] = useState("카카오 연결에 실패했습니다. 다시 시도해 주세요.");
  const started = useRef(false);
  const [isMergeOffered, setIsMergeOffered] = useState(false);
  const [isRestarting, setIsRestarting] = useState(false);

  useEffect(() => {
    if (!code || !state || hasError || started.current) return;
    started.current = true;
    window.history.replaceState(null, "", "/settings/login-methods/kakao-callback");
    void (async () => {
      const consentedUserId = takeKakaoMergeConsent();
      // 동의한 계정과 지금 로그인한 계정이 같을 때만 합치기를 요청한다. 확인하지 못하면 합치지 않고 다시 묻는다.
      const isConsented =
        consentedUserId !== null && (await fetchMe().catch(() => null))?.userId === consentedUserId;
      await linkKakaoLoginMethod({
        code,
        state,
        ...(isConsented ? { mergeUnusedAccount: true as const } : {}),
      });
    })()
      .then(() => setStatus("done"))
      .catch((caught: unknown) => {
        setIsMergeOffered(canMergeUnusedAccount(caught));
        setMessage(describeAuthError(caught, "카카오 연결에 실패했습니다. 다시 시도해 주세요."));
        setStatus("failed");
      });
  }, [code, state, hasError]);

  /** 카카오 인증 코드는 이미 썼으므로 동의를 기억하고 인증부터 다시 시작한다. */
  async function restartWithConsent() {
    setIsRestarting(true);
    try {
      const { userId } = await fetchMe();
      if (await ensureStepUp()) {
        rememberKakaoMergeConsent(userId);
        window.location.assign(KAKAO_LINK_START_PATH);
        return;
      }
      setIsMergeOffered(false);
    } catch (caught) {
      setIsMergeOffered(false);
      setMessage(
        describeAuthError(caught, "카카오 연결을 시작하지 못했습니다. 다시 시도해 주세요."),
      );
    } finally {
      setIsRestarting(false);
    }
  }

  if (status === "working") return <PageSkeleton label="카카오 로그인을 연결하는 중입니다." />;
  return (
    <AuthFrame
      title={status === "done" ? "카카오 로그인을 연결했습니다" : "연결하지 못했습니다"}
      width="sm"
    >
      <div className="flex flex-col gap-4">
        {status === "failed" ? <FormAlert>{message}</FormAlert> : null}
        <Link
          href="/settings/login-methods"
          className="text-caption font-semibold text-primary hover:underline"
        >
          로그인 방식으로 돌아가기
        </Link>
      </div>
      <MergeAccountDialog
        isOpen={isMergeOffered}
        isPending={isRestarting}
        onConfirm={() => void restartWithConsent()}
        onCancel={() => setIsMergeOffered(false)}
      />
    </AuthFrame>
  );
}
