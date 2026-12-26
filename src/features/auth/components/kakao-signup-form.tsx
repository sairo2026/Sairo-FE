"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import { TextField } from "@/shared/components/ui/text-field";
import { countCodePoints } from "@/shared/lib/format";
import { fetchMe, fetchSignupTerms, signupWithKakao } from "../api/account.api";
import { describeAuthError } from "@/shared/lib/api-messages";
import { landingPathFor } from "../model/landing";
import { AuthFrame, FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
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
  KAKAO_LINK_NOTICE,
  KAKAO_LINK_SUMMARY,
  KAKAO_SIGNUP_PHONE_UNVERIFIED_NOTICE,
  PHONE_VERIFICATION_NOTICE,
  SIGNUP_TERMS_COPY,
} from "../model/legal-copy";
import { TermsVersionChangedDialog } from "./terms-version-changed-dialog";
import type { ChangedTerm } from "./terms-version-changed-dialog";
import { breakSentences } from "@/shared/lib/sentences";
import { announceSessionChange } from "@/shared/session/session-broadcast";
import { LegalNoticeBox } from "@/shared/legal-notices/legal-notice-box";
import { SIGNUP_NOTICE } from "@/shared/legal-notices/notices";
import { withLegalNotice } from "@/shared/legal-notices/confirmation-port";
import { useLegalNoticeGate } from "@/shared/legal-notices/use-legal-notice-gate";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_MAX = 100;

export function KakaoSignupForm({ pricingNote }: { pricingNote?: ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const meQuery = useQuery({ queryKey: ["auth", "me"], queryFn: fetchMe, retry: false });
  const termsQuery = useQuery({
    queryKey: ["auth", "terms", "SIGNUP"],
    queryFn: fetchSignupTerms,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  const [nameInput, setNameInput] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [phoneTicket, setPhoneTicket] = useState<string | null>(null);
  const [referenceEmail, setReferenceEmail] = useState("");
  const [selection, setSelection] = useState<TermsSelection>({});
  // ① 서비스 이용 권한 안내 확인. 약관 선택(selection)과 섞지 않는다.
  const noticeGate = useLegalNoticeGate(SIGNUP_NOTICE);
  const [nameError, setNameError] = useState<string>();
  const [emailError, setEmailError] = useState<string>();
  const [termsError, setTermsError] = useState<string>();
  const [phoneError, setPhoneError] = useState<string>();
  const [submitError, setSubmitError] = useState<string>();
  const [changedTerms, setChangedTerms] = useState<ChangedTerm[] | null>(null);
  const [changedCodes, setChangedCodes] = useState<string[]>([]);
  const [isConflict, setIsConflict] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  const isUnauthenticated = meQuery.error instanceof ApiError && meQuery.error.status === 401;
  useEffect(() => {
    if (isUnauthenticated) router.replace("/login");
  }, [isUnauthenticated, router]);

  const name = nameInput ?? meQuery.data?.displayName ?? "";

  if (isConflict && phoneTicket) {
    return (
      <ExistingAccountNotice
        proof={{ verifiedPhoneTicket: phoneTicket }}
        onBack={() => {
          setIsConflict(false);
          setPhoneTicket(null);
        }}
      />
    );
  }

  if (meQuery.isPending || isUnauthenticated)
    return <PageSkeleton label="가입 정보를 확인하는 중입니다." />;
  if (meQuery.isError) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(meQuery.error)}
        error={meQuery.error}

        onRetry={() => void meQuery.refetch()}
      />
    );
  }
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
  const terms = visibleTerms([...termsQuery.data.items], false);
  if (terms.length === 0) {
    return (
      <AuthFrame title="카카오 회원가입" width="sm">
        <EmptyState
          title="지금은 가입할 수 없습니다"
          description="적용 중인 약관을 찾지 못했습니다. 잠시 뒤에 다시 시도해 주세요."
          action={<Button onClick={() => void termsQuery.refetch()}>다시 불러오기</Button>}
        />
      </AuthFrame>
    );
  }
  const titles = Object.fromEntries(terms.map((item) => [item.termsCode, item.title]));

  async function submit() {
    if (!noticeGate.canProceed) return;
    let isValid = true;
    const trimmed = name.trim();
    if (trimmed === "" || countCodePoints(trimmed) > NAME_MAX) {
      setNameError(`이름을 1자 이상 ${NAME_MAX}자 이하로 입력해 주세요.`);
      isValid = false;
    }
    if (referenceEmail.trim() !== "" && !EMAIL_PATTERN.test(referenceEmail.trim())) {
      setEmailError("이메일 주소를 올바르게 입력해 주세요.");
      isValid = false;
    }
    if (phoneRequired ? !phoneTicket : !PHONE_PATTERN.test(phone)) {
      setPhoneError(
        phoneRequired
          ? "휴대폰 번호 인증을 완료해 주세요."
          : "휴대폰 번호를 010-0000-0000 형식으로 입력해 주세요.",
      );
      isValid = false;
    }
    if (!areRequiredTermsAgreed(terms, selection, false)) {
      setTermsError(
        hasBlockingTermsVersionMismatch(terms, false)
          ? SIGNUP_TERMS_COPY.versionMismatchError
          : SIGNUP_TERMS_COPY.requiredError,
      );
      isValid = false;
    }
    if (!isValid || (phoneRequired && !phoneTicket)) return;

    setIsBusy(true);
    setSubmitError(undefined);
    try {
      const result = await signupWithKakao(
        withLegalNotice(
          {
            displayName: trimmed,
            ...(phoneRequired ? { verifiedPhoneTicket: phoneTicket ?? undefined } : { phone }),
            kakaoReferenceEmail: referenceEmail.trim() === "" ? null : referenceEmail.trim(),
            agreedTerms: selectedSignupAgreements(terms, selection, false),
          },
          noticeGate.requireConfirmation(),
        ),
      );
      announceSessionChange({ type: "signed-in", scope: "member" });
      queryClient.clear();
      router.replace(landingPathFor(result));
    } catch (error) {
      await handleError(error);
    } finally {
      setIsBusy(false);
    }
  }

  async function handleError(error: unknown) {
    // 안내 문구가 바뀐 경우: 입력은 그대로 두고 최신 문구를 다시 확인하게 한다.
    if (noticeGate.onSubmitError(error)) {
      setSubmitError(
        describeAuthError(error, "가입하지 못했습니다. 잠시 뒤에 다시 시도해 주세요."),
      );
      return;
    }
    if (error instanceof ApiError) {
      if (error.code === "TERMS_VERSION_CHANGED") {
        const changed: ChangedTerm[] = (error.details.changedItems ?? []).map((item) => {
          const termsCode = typeof item.termsCode === "string" ? item.termsCode : "";
          return {
            termsCode,
            title: titles[termsCode] ?? termsCode,
            changeSummary: typeof item.changeSummary === "string" ? item.changeSummary : null,
            documentUrl: typeof item.documentUrl === "string" ? item.documentUrl : null,
          };
        });
        const changedCodes = new Set(changed.map((item) => item.termsCode));
        setSelection((current) =>
          Object.fromEntries(Object.entries(current).filter(([code]) => !changedCodes.has(code))),
        );
        setChangedTerms(changed);
        setChangedCodes(changed.map((item) => item.termsCode));
        await termsQuery.refetch();
        return;
      }
      if (error.code === "PHONE_ALREADY_REGISTERED") {
        setIsConflict(true);
        return;
      }
      if (phoneRequired && (error.code === "TOKEN_EXPIRED" || error.code === "TOKEN_INVALID")) {
        setPhoneTicket(null);
        setPhoneError("인증 시간이 지났습니다. 휴대폰 번호를 다시 인증해 주세요.");
        return;
      }
    }
    setSubmitError(describeAuthError(error, "가입하지 못했습니다. 잠시 뒤에 다시 시도해 주세요."));
  }

  return (
    <>
      <AuthFrame
        variant="form"
        title="카카오 회원가입"
        description="카카오 인증을 마쳤습니다. 가입 정보와 약관을 확인해 주세요."
      >
        {pricingNote}
        <form
          noValidate
          className="flex flex-col gap-8"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <TextField
            label="이름"
            value={name}
            onValueChange={(next) => {
              setNameInput(next);
              setNameError(undefined);
            }}
            autoComplete="name"
            error={nameError}
            required
          />
          <div className="flex flex-col gap-2">
            <PhoneVerificationField
              verificationRequired={phoneRequired}
              unverifiedNotice={KAKAO_SIGNUP_PHONE_UNVERIFIED_NOTICE}
              purpose="SIGNUP"
              phone={phone}
              onPhoneChange={(next) => {
                setPhone(next);
                setPhoneError(undefined);
              }}
              isVerified={phoneTicket !== null}
              onVerified={(ticket) => {
                setPhoneTicket(ticket);
                setPhoneError(undefined);
              }}
              onReset={() => setPhoneTicket(null)}
            />
            {phoneError ? (
              <p role="alert" className="text-caption text-danger">
                {phoneError}
              </p>
            ) : null}
            {phoneRequired ? (
              <p className="text-caption text-ink-2">{PHONE_VERIFICATION_NOTICE}</p>
            ) : null}
          </div>
          <TextField
            label="참고 이메일 (선택)"
            value={referenceEmail}
            onValueChange={(next) => {
              setReferenceEmail(next);
              setEmailError(undefined);
            }}
            inputMode="email"
            autoComplete="email"
            placeholder="email@email.com"
            error={emailError}
            hint="인증하지 않으며 로그인에는 쓰이지 않습니다."
          />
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
            hasLoginEmail={false}
          />
          <CollectionNoticeTable />
          {submitError ? <FormAlert>{submitError}</FormAlert> : null}
          <FormNotice>
            카카오 계정과 같은 이메일이 있어도 기존 이메일 계정과 합쳐지지 않습니다.
          </FormNotice>
          <p className="text-caption text-ink-2">{KAKAO_LINK_SUMMARY}</p>
          <details className="rounded-control border border-line bg-surface px-4 py-3">
            <summary className="cursor-pointer text-body font-medium text-ink">
              카카오 계정 연결·해제 안내 자세히 보기
            </summary>
            <p className="mt-3 whitespace-pre-line text-caption text-ink-2">
              {breakSentences(KAKAO_LINK_NOTICE)}
            </p>
          </details>
          <div className="mt-2 flex justify-center gap-4">
            <Link
              href="/login"
              className="inline-flex h-12 min-w-[120px] items-center justify-center rounded-control bg-primary-soft px-10 font-medium text-ink-2 hover:bg-primary-line"
            >
              취소
            </Link>
            <Button type="submit" isLoading={isBusy} disabled={!noticeGate.canProceed}>
              회원가입하기
            </Button>
          </div>
        </form>
      </AuthFrame>
      {changedTerms ? (
        <TermsVersionChangedDialog items={changedTerms} onConfirm={() => setChangedTerms(null)} />
      ) : null}
    </>
  );
}
