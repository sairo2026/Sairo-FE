"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import { TextField } from "@/shared/components/ui/text-field";
import { countCodePoints } from "@/shared/lib/format";
import {
  fetchSignupTerms,
  sendSignupEmailVerification,
  signupWithEmail,
  verifySignupEmail,
} from "../api/account.api";
import { formatClock, useCountdown } from "../hooks/use-countdown";
import { findEmailLinkProblem, useEmailLinkStatus } from "../hooks/use-email-link-status";
import { describeAuthError, fieldErrorMap, isApiCode } from "@/shared/lib/api-messages";
import { landingPathFor } from "../model/landing";
import {
  PASSWORD_REQUIREMENTS,
  passwordFeedback,
  validatePasswordInput,
} from "../model/password-policy";
import {
  clearSignupDraft,
  saveSignupDraft,
  useSignupDraft,
  useSignupDraftSessionVersion,
} from "../model/signup-draft";
import { AuthFrame, FormAlert } from "@/shared/components/feedback/form-frame";
import { ExistingAccountNotice } from "./existing-account-notice";
import { PHONE_PATTERN, PhoneVerificationField } from "./phone-verification-field";
import {
  CollectionNoticeTable,
  TermsAgreementSection,
  areRequiredTermsAgreed,
  hasBlockingTermsVersionMismatch,
  selectedSignupAgreements,
  visibleTerms,
} from "./terms-agreement-section";
import type { TermsSelection } from "./terms-agreement-section";
import {
  EMAIL_SIGNUP_PHONE_UNVERIFIED_NOTICE,
  PHONE_VERIFICATION_NOTICE,
  SIGNUP_TERMS_COPY,
} from "../model/legal-copy";
import { TermsVersionChangedDialog } from "./terms-version-changed-dialog";
import type { ChangedTerm } from "./terms-version-changed-dialog";
import { announceSessionChange } from "@/shared/session/session-broadcast";
import { LegalNoticeBox } from "@/shared/legal-notices/legal-notice-box";
import { SIGNUP_NOTICE } from "@/shared/legal-notices/notices";
import { withLegalNotice } from "@/shared/legal-notices/confirmation-port";
import { useLegalNoticeGate } from "@/shared/legal-notices/use-legal-notice-gate";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_MAX = 100;
const termsQueryKey = ["auth", "terms", "SIGNUP"] as const;
const EMAIL_REQUEST_RECEIPT =
  "인증 링크 요청을 접수했습니다. 받은편지함과 스팸함을 확인해 주세요. 링크는 30분 동안 한 번만 사용할 수 있습니다.";
const EMAIL_REQUEST_FAILURE = "인증 링크를 요청하지 못했습니다. 다시 시도해 주세요.";
const LINK_EXPIRED =
  "인증 링크를 쓸 수 있는 시간(30분)이 지났습니다. 아래에서 새 인증 링크를 받아 주세요.";
// 이미 쓴 링크, 새 링크로 바뀐 링크, 잘못된 링크를 구분해 주지 않는 서버에서는 하나로 단정하지 않는다.
const LINK_UNUSABLE =
  "더 이상 쓸 수 없는 인증 링크입니다. 링크는 한 번만 쓸 수 있고, 새로 받으면 이전 링크는 열리지 않습니다. 가장 최근 메일의 링크를 열거나 아래에서 새 인증 링크를 받아 주세요.";

type Step = "info" | "password";
type TokenState = "none" | "verifying" | "failed";

function describeLinkError(error: unknown): string {
  if (isApiCode(error, "TOKEN_EXPIRED")) return LINK_EXPIRED;
  if (isApiCode(error, "TOKEN_INVALID")) return LINK_UNUSABLE;
  return describeAuthError(error, "이메일 인증 링크를 확인하지 못했습니다. 새 링크를 받아 주세요.");
}

/**
 * 인증을 마친 이메일 안내. 인증한 주소는 서버가 돌려줄 때만 보인다.
 * 다시 입력해야 하는 빈 칸으로 보이지 않도록 입력칸 대신 안내로 둔다.
 */
function VerifiedEmailNotice({ email, children }: { email: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-control bg-surface px-4 py-3">
      <p className="text-body font-semibold text-ink">이메일 인증</p>
      <p className="text-caption font-semibold text-primary">인증이 완료되었습니다.</p>
      <p className="text-caption text-ink-2">
        {email ? `${email}(으)로 가입합니다.` : "방금 연 인증 메일을 받은 이메일로 가입합니다."}{" "}
        이메일을 다시 입력하지 않아도 됩니다.
      </p>
      {children}
    </div>
  );
}

function readChangedTerms(error: ApiError, titles: Record<string, string>): ChangedTerm[] {
  const raw = error.details.changedItems ?? [];
  return raw.map((item) => {
    const termsCode = typeof item.termsCode === "string" ? item.termsCode : "";
    return {
      termsCode,
      title: titles[termsCode] ?? termsCode,
      changeSummary: typeof item.changeSummary === "string" ? item.changeSummary : null,
      documentUrl: typeof item.documentUrl === "string" ? item.documentUrl : null,
    };
  });
}

export function SignupEmailFlow(props: Parameters<typeof SignupEmailForm>[0]) {
  const version = useSignupDraftSessionVersion();
  const [initialVersion] = useState(version);
  const [link, setLink] = useState({ value: props.token, index: 0 });
  if (link.value !== props.token) setLink({ value: props.token, index: link.index + 1 });
  // 계정이 바뀌면 이전 화면에 남았던 입력과 인증 티켓을 버린다.
  // 이전 가입 흐름에서 이미 소비한 링크도 새 폼에 넘기지 않는다.
  return (
    <SignupEmailForm
      key={String(version) + "-" + link.index}
      {...props}
      token={version === initialVersion ? props.token : undefined}
    />
  );
}

function SignupEmailForm({ token, pricingNote }: { token?: string; pricingNote?: ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const termsQuery = useQuery({
    queryKey: termsQueryKey,
    queryFn: fetchSignupTerms,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  const [step, setStep] = useState<Step>("info");
  const draft = useSignupDraft();
  const [nameInput, setName] = useState<string | null>(null);
  const [emailInput, setEmail] = useState<string | null>(null);
  const [phoneInput, setPhone] = useState<string | null>(null);
  const name = nameInput ?? "";
  const email = emailInput ?? (token ? "" : draft.email);
  const phone = phoneInput ?? "";
  const [emailTicket, setEmailTicket] = useState<string | null>(null);
  const [phoneTicket, setPhoneTicket] = useState<string | null>(null);
  const [selection, setSelection] = useState<TermsSelection>({});
  // ① 서비스 이용 권한 안내 확인. 약관 선택(selection)과 섞지 않으며 가입 초안에도 저장하지 않는다.
  const noticeGate = useLegalNoticeGate(SIGNUP_NOTICE);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [tokenState, setTokenState] = useState<TokenState>(token ? "verifying" : "none");
  const [tokenMessage, setTokenMessage] = useState<string>();
  const [emailRequestAccepted, setEmailRequestAccepted] = useState(false);
  const [emailError, setEmailError] = useState<string>();
  const [nameError, setNameError] = useState<string>();
  const [termsError, setTermsError] = useState<string>();
  const [passwordError, setPasswordError] = useState<string>();
  const [confirmError, setConfirmError] = useState<string>();
  const [submitError, setSubmitError] = useState<string>();
  const [changedTerms, setChangedTerms] = useState<ChangedTerm[] | null>(null);
  const [changedCodes, setChangedCodes] = useState<string[]>([]);
  const [conflictCode, setConflictCode] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const resend = useCountdown();
  const [statusTicket, setStatusTicket] = useState<string>();
  const linkStatus = useEmailLinkStatus(emailTicket ? undefined : statusTicket);
  const emailInputVersion = useRef(0);
  const verifiedToken = useRef<string | null>(null);

  useEffect(() => {
    if (!token || verifiedToken.current === token) return;
    verifiedToken.current = token;
    window.history.replaceState(null, "", "/signup/verify-email");
    verifySignupEmail(token)
      .then((result) => {
        if (verifiedToken.current !== token) return;
        setTokenMessage(undefined);
        setEmailError(undefined);
        setEmailRequestAccepted(false);
        setSubmitError(undefined);
        setEmailTicket(result.verifiedEmailTicket);
        if (result.verifiedEmail) setEmail(result.verifiedEmail);
        setConflictCode(result.existingAccountFound ? "EMAIL_ALREADY_REGISTERED" : null);
        if (result.existingAccountFound) clearSignupDraft();
        setTokenState("none");
      })
      .catch(async (error: unknown) => {
        const message = (await findEmailLinkProblem(error, token)) ?? describeLinkError(error);
        if (verifiedToken.current !== token) return;
        setTokenState("failed");
        setTokenMessage(message);
      });
  }, [token]);

  useEffect(() => {
    if (email && !token) saveSignupDraft({ name: "", email, phone: "" });
  }, [email, token]);

  const emailConflict = conflictCode === "EMAIL_ALREADY_REGISTERED" ? emailTicket : null;
  const phoneConflict = conflictCode === "PHONE_ALREADY_REGISTERED" ? phoneTicket : null;
  const proof = emailConflict
    ? { verifiedEmailTicket: emailConflict }
    : phoneConflict
      ? { verifiedPhoneTicket: phoneConflict }
      : null;
  if (proof) {
    return (
      <ExistingAccountNotice
        proof={proof}
        onBack={() => {
          setConflictCode(null);
          if (emailConflict) setEmailTicket(null);
          if (phoneConflict) setPhoneTicket(null);
          setPassword("");
          setConfirm("");
          setStep("info");
        }}
      />
    );
  }

  if (tokenState === "verifying") return <PageSkeleton label="이메일 인증을 확인하는 중입니다." />;
  if (termsQuery.isPending) return <PageSkeleton label="약관을 불러오는 중입니다." />;
  if (termsQuery.isError) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(termsQuery.error)}
        error={termsQuery.error}

        onRetry={() => void termsQuery.refetch()}
      />
    );
  }

  const phoneRequired = termsQuery.data.phoneVerificationRequired;
  const terms = visibleTerms([...termsQuery.data.items], true);
  if (terms.length === 0) {
    return (
      <AuthFrame title="회원가입" width="sm">
        <EmptyState
          title="지금은 가입할 수 없습니다"
          description="적용 중인 약관을 찾지 못했습니다. 잠시 뒤에 다시 시도해 주세요."
          action={<Button onClick={() => void termsQuery.refetch()}>다시 불러오기</Button>}
        />
      </AuthFrame>
    );
  }
  const titles = Object.fromEntries(terms.map((item) => [item.termsCode, item.title]));

  async function sendEmailLink() {
    if (isBusy || resend.remaining > 0) return;
    if (!EMAIL_PATTERN.test(email.trim())) {
      setEmailError("이메일 주소를 올바르게 입력해 주세요.");
      return;
    }
    setIsBusy(true);
    // 새 메일을 요청하면 지난 링크와 지난 가입 시도의 오류는 더 할 일이 없으므로 결과와 관계없이 지운다.
    setEmailError(undefined);
    setTokenState("none");
    setTokenMessage(undefined);
    setSubmitError(undefined);
    const version = emailInputVersion.current;
    try {
      const result = await sendSignupEmailVerification(email.trim());
      if (emailInputVersion.current !== version) return;
      resend.start(result.resendAfterSeconds);
      setEmailRequestAccepted(result.accepted);
      setStatusTicket(result.accepted ? result.statusTicket : undefined);
      if (!result.accepted) setEmailError(EMAIL_REQUEST_FAILURE);
    } catch (error) {
      if (emailInputVersion.current !== version) return;
      if (error instanceof ApiError && error.status === 429 && error.retryAfterSeconds) {
        resend.start(error.retryAfterSeconds);
        setEmailError(
          `${describeAuthError(error, EMAIL_REQUEST_FAILURE)} 받은 메일이 여러 개라면 가장 최근 인증 링크를 열어 주세요.`,
        );
        return;
      }
      const sensitiveDeliveryError =
        error instanceof ApiError &&
        (error.code === "EMAIL_ALREADY_REGISTERED" || error.code === "EMAIL_DELIVERY_UNAVAILABLE");
      setEmailError(
        sensitiveDeliveryError
          ? EMAIL_REQUEST_FAILURE
          : describeAuthError(error, EMAIL_REQUEST_FAILURE),
      );
    } finally {
      setIsBusy(false);
    }
  }

  function goToPassword() {
    if (!noticeGate.canProceed) return;
    let isValid = true;
    const trimmed = name.trim();
    if (trimmed === "" || countCodePoints(trimmed) > NAME_MAX) {
      setNameError(`이름을 1자 이상 ${NAME_MAX}자 이하로 입력해 주세요.`);
      isValid = false;
    } else {
      setNameError(undefined);
    }
    if (!emailTicket) {
      setEmailError("이메일 인증을 완료해 주세요.");
      isValid = false;
    }
    const isPhoneReady = phoneRequired ? phoneTicket !== null : PHONE_PATTERN.test(phone);
    if (!isPhoneReady) isValid = false;
    if (!areRequiredTermsAgreed(terms, selection)) {
      setTermsError(
        hasBlockingTermsVersionMismatch(terms)
          ? SIGNUP_TERMS_COPY.versionMismatchError
          : SIGNUP_TERMS_COPY.requiredError,
      );
      isValid = false;
    } else {
      setTermsError(undefined);
    }
    if (!isPhoneReady) {
      setSubmitError(
        phoneRequired
          ? "휴대폰 번호 인증을 완료해 주세요."
          : "휴대폰 번호를 010-0000-0000 형식으로 입력해 주세요.",
      );
    } else {
      setSubmitError(undefined);
    }
    if (isValid) setStep("password");
  }

  async function submit() {
    if (!noticeGate.canProceed) return;
    const passwordProblem = validatePasswordInput(password);
    setPasswordError(passwordProblem ?? undefined);
    const mismatch = password !== confirm ? "비밀번호가 일치하지 않습니다." : undefined;
    setConfirmError(mismatch);
    if (passwordProblem || mismatch || !emailTicket) return;
    if (phoneRequired && !phoneTicket) return;

    setIsBusy(true);
    setSubmitError(undefined);
    try {
      const agreedTerms = selectedSignupAgreements(terms, selection);
      const result = await signupWithEmail(
        withLegalNotice(
          {
            verifiedEmailTicket: emailTicket,
            ...(phoneRequired ? { verifiedPhoneTicket: phoneTicket ?? undefined } : { phone }),
            password,
            displayName: name.trim(),
            agreedTerms,
          },
          noticeGate.requireConfirmation(),
        ),
      );
      clearSignupDraft();
      announceSessionChange({ type: "signed-in", scope: "member" });
      queryClient.clear();
      router.replace(landingPathFor(result));
    } catch (error) {
      await handleSubmitError(error);
    } finally {
      setIsBusy(false);
    }
  }

  async function handleSubmitError(error: unknown) {
    // 안내 문구가 바뀐 경우: 입력은 그대로 두고 안내가 보이는 첫 단계에서 최신 문구를 다시 확인하게 한다.
    if (noticeGate.onSubmitError(error)) {
      setStep("info");
      setSubmitError(
        describeAuthError(error, "가입하지 못했습니다. 잠시 뒤에 다시 시도해 주세요."),
      );
      return;
    }
    if (error instanceof ApiError) {
      if (error.code === "TERMS_VERSION_CHANGED") {
        const changed = readChangedTerms(error, titles);
        const changedCodes = new Set(changed.map((item) => item.termsCode));
        setSelection((current) =>
          Object.fromEntries(Object.entries(current).filter(([code]) => !changedCodes.has(code))),
        );
        setChangedTerms(changed);
        setChangedCodes(changed.map((item) => item.termsCode));
        setStep("info");
        await termsQuery.refetch();
        return;
      }
      if (error.code === "EMAIL_ALREADY_REGISTERED" || error.code === "PHONE_ALREADY_REGISTERED") {
        setConflictCode(error.code);
        return;
      }
      if (error.code === "TOKEN_EXPIRED" || error.code === "TOKEN_INVALID") {
        setEmailTicket(null);
        setPhoneTicket(null);
        setPassword("");
        setConfirm("");
        setSelection({});
        setStep("info");
        setSubmitError(
          phoneRequired
            ? "인증 시간이 지났거나 인증 정보가 올바르지 않습니다. 이메일과 휴대폰 인증을 다시 해 주세요."
            : "인증 시간이 지났거나 인증 정보가 올바르지 않습니다. 이메일 인증을 다시 해 주세요.",
        );
        return;
      }
      const fieldErrors = fieldErrorMap(error);
      if (fieldErrors.password) {
        setPasswordError(fieldErrors.password);
        return;
      }
      if (fieldErrors.displayName) {
        setNameError("이름을 확인해 주세요.");
        setStep("info");
        return;
      }
    }
    setSubmitError(describeAuthError(error, "가입하지 못했습니다. 잠시 뒤에 다시 시도해 주세요."));
  }

  return (
    <>
      <AuthFrame
        variant="form"
        title={step === "info" ? "기본 가입 정보 입력" : "비밀번호 설정"}
        description={
          step === "info"
            ? emailTicket
              ? "이름과 휴대폰 번호를 입력하고 약관을 확인해 주세요."
              : "먼저 이메일을 인증해 주세요. 이름과 휴대폰 번호는 메일의 링크를 연 화면에서 입력합니다."
            : "로그인할 비밀번호를 설정하면 가입이 완료됩니다."
        }
        descriptionSize="caption"
        contentGap={tokenState === "failed" ? "compact" : undefined}
      >
        {tokenState === "failed" ? (
          <div className="mb-4">
            <FormAlert>{tokenMessage}</FormAlert>
          </div>
        ) : null}
        {pricingNote}
        {step === "info" ? (
          <form
            noValidate
            className="flex flex-col gap-8"
            onSubmit={(event) => {
              event.preventDefault();
              if (emailTicket) goToPassword();
              else void sendEmailLink();
            }}
          >
            {emailTicket ? (
              <VerifiedEmailNotice email={email}>
                <p className="text-caption text-ink-2">
                  새로고침하면 다시 인증해야 합니다. 인증 후 10분 안에 가입을 마쳐 주세요.
                </p>
              </VerifiedEmailNotice>
            ) : (
              <div className="flex flex-col gap-2">
                <TextField
                  label="이메일 인증"
                  value={email}
                  onValueChange={(next) => {
                    setEmail(next);
                    if (next.trim() === email.trim()) return;
                    emailInputVersion.current += 1;
                    setEmailError(undefined);
                    setEmailRequestAccepted(false);
                    setStatusTicket(undefined);
                    resend.start(0);
                  }}
                  inputMode="email"
                  autoComplete="email"
                  placeholder="email@email.com"
                  actionLabel={emailRequestAccepted ? "재발송" : "인증 링크 받기"}
                  onAction={() => void sendEmailLink()}
                  isActionDisabled={isBusy || resend.remaining > 0}
                  timerText={resend.remaining > 0 ? formatClock(resend.remaining) : undefined}
                  error={linkStatus.isVerified ? undefined : emailError}
                  statusText={
                    linkStatus.notice
                      ? linkStatus.notice
                      : emailRequestAccepted
                        ? resend.remaining > 0
                          ? `${EMAIL_REQUEST_RECEIPT} ${resend.remaining}초 뒤 재발송할 수 있습니다.`
                          : EMAIL_REQUEST_RECEIPT
                        : undefined
                  }
                  hint={
                    emailRequestAccepted
                      ? undefined
                      : "링크는 30분 동안 한 번만 사용할 수 있습니다."
                  }
                  required
                />
                {emailRequestAccepted && !linkStatus.notice ? (
                  <p className="text-caption text-ink-2">
                    메일의 링크를 열면 그 화면에서 가입이 이어집니다. 다시 보내면 이전 링크는 쓸 수
                    없습니다.
                  </p>
                ) : null}
              </div>
            )}
            {emailTicket ? (
              <>
                <TextField
                  label="이름"
                  value={name}
                  onValueChange={(next) => {
                    setName(next);
                    setNameError(undefined);
                  }}
                  autoComplete="name"
                  error={nameError}
                  required
                />
                <PhoneVerificationField
                  verificationRequired={phoneRequired}
                  unverifiedNotice={EMAIL_SIGNUP_PHONE_UNVERIFIED_NOTICE}
                  purpose="SIGNUP"
                  phone={phone}
                  onPhoneChange={setPhone}
                  isVerified={phoneTicket !== null}
                  onVerified={setPhoneTicket}
                  onReset={() => setPhoneTicket(null)}
                />
                {phoneRequired ? (
                  <p className="text-caption text-ink-2">{PHONE_VERIFICATION_NOTICE}</p>
                ) : null}
                <LegalNoticeBox {...noticeGate.boxProps} />
                <TermsAgreementSection
                  items={terms}
                  selection={selection}
                  onChange={(next) => {
                    setSelection(next);
                    setTermsError(undefined);
                  }}
                  error={termsError}
                  changedCodes={changedCodes}
                />
              </>
            ) : null}
            <CollectionNoticeTable />
            {submitError ? <FormAlert>{submitError}</FormAlert> : null}
            <div className="mt-2 flex justify-center gap-4">
              <Link
                href="/login"
                className="inline-flex h-12 min-w-[120px] items-center justify-center rounded-control bg-primary-soft px-10 font-medium text-ink-2 hover:bg-primary-line"
              >
                취소
              </Link>
              {emailTicket ? (
                <Button type="submit" disabled={!noticeGate.canProceed}>
                  다음
                </Button>
              ) : null}
            </div>
          </form>
        ) : (
          <form
            noValidate
            className="flex flex-col gap-8"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <VerifiedEmailNotice email={email} />
            <TextField
              label="비밀번호 설정"
              kind="password"
              showPasswordToggle
              value={password}
              onValueChange={(next) => {
                setPassword(next);
                setPasswordError(undefined);
              }}
              autoComplete="new-password"
              placeholder="8~12자 이내의 비밀번호를 입력해 주세요."
              error={passwordError}
              statusText={passwordError ? undefined : passwordFeedback(password)}
              hint="8자 이상 12자 이하로 입력해 주세요."
              required
            />
            <p className="text-caption text-ink-2">{PASSWORD_REQUIREMENTS}</p>
            <TextField
              label="비밀번호 확인"
              kind="password"
              showPasswordToggle
              value={confirm}
              onValueChange={(next) => {
                setConfirm(next);
                setConfirmError(undefined);
              }}
              autoComplete="new-password"
              placeholder="설정한 비밀번호를 다시 입력해 주세요."
              error={confirmError}
              required
            />
            {submitError ? <FormAlert>{submitError}</FormAlert> : null}
            <div className="mt-2 flex justify-center gap-4">
              <Button variant="cancel" onClick={() => setStep("info")}>
                이전
              </Button>
              <Button type="submit" isLoading={isBusy} disabled={!noticeGate.canProceed}>
                회원가입하기
              </Button>
            </div>
          </form>
        )}
      </AuthFrame>
      {changedTerms ? (
        <TermsVersionChangedDialog items={changedTerms} onConfirm={() => setChangedTerms(null)} />
      ) : null}
    </>
  );
}
