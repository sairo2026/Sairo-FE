"use client";

import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type {
  ApproverOtpSendRequest,
  ApproverSessionResponse,
} from "@/lib/api/contracts/visit.schema";
import { ApiError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { TextField } from "@/shared/components/ui/text-field";
import { sendApproverOtp, verifyApproverOtp } from "../api/review.api";
import { useApproverPhoneAccountAvailability } from "../hooks/approver-phone-account";
import { describeVisitError, fieldErrorMap } from "../model/messages";

export const OTP_LENGTH = 6;
export const OTP_MAX_ATTEMPTS = 5;
export const APPROVER_PHONE_ACCOUNT_UNAVAILABLE_NOTICE =
  "번호 인증 계정은 현재 제공하지 않는 기능입니다. 승인자 링크로 조건 입력, 신청 비교와 선택, 확정 일정 확인은 그대로 할 수 있습니다.";

export const APPROVER_REAUTH_UNAVAILABLE_NOTICE =
  "지금은 번호 인증을 할 수 없어 계정 해지를 진행할 수 없습니다. 잠시 뒤 다시 시도하거나 담당 사무소에 문의해 주세요.";

function PhoneAccountUnavailable({
  purpose,
  linkToken,
  onRetry,
  isRetrying = false,
}: {
  purpose: ApproverOtpSendRequest["purpose"];
  linkToken?: string | null;
  /** 있으면 같은 입력값으로 발송을 다시 시도하는 버튼을 보인다(폼이 없는 안내 화면용). */
  onRetry?: () => void;
  isRetrying?: boolean;
}) {
  const retry = onRetry ? (
    <div>
      <Button variant="outlined" size="sm" isLoading={isRetrying} onClick={onRetry}>
        다시 시도
      </Button>
    </div>
  ) : null;
  // 해지 재인증은 승인자 링크에서 이어 갈 수 없으므로 링크 복귀 안내 없이 해지를 못 한다는 사실만 알린다.
  if (purpose === "REAUTH") {
    return (
      <div className="flex flex-col gap-3">
        <FormNotice>{APPROVER_REAUTH_UNAVAILABLE_NOTICE}</FormNotice>
        {retry}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <FormNotice>{APPROVER_PHONE_ACCOUNT_UNAVAILABLE_NOTICE}</FormNotice>
      {retry}
      {linkToken ? (
        <div>
          <a
            href={`/approver#${encodeURIComponent(linkToken)}`}
            referrerPolicy="no-referrer"
            className="text-caption font-semibold text-primary underline clickable-link"
          >
            승인자 링크로 돌아가기
          </a>
        </div>
      ) : (
        <p className="text-caption text-ink-2">받은 승인자 링크를 다시 열어 계속 사용해 주세요.</p>
      )}
    </div>
  );
}

function formatRemaining(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function ApproverOtpForm({
  purpose,
  linkToken,
  noticeVersion,
  submitLabel,
  onVerified,
}: {
  purpose: ApproverOtpSendRequest["purpose"];
  linkToken?: string | null;
  noticeVersion?: string | null;
  submitLabel: string;
  onVerified: (session: ApproverSessionResponse) => void;
}) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [expiresIn, setExpiresIn] = useState(0);
  const [resendIn, setResendIn] = useState(0);
  const [attemptsLeft, setAttemptsLeft] = useState(OTP_MAX_ATTEMPTS);
  const [phoneError, setPhoneError] = useState<string>();
  const [codeError, setCodeError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [rateLimit, setRateLimit] = useState<number>();
  const [smsUnavailable, setSmsUnavailable] = useState(false);
  // 이 화면에서 새로 성공한 조회가 휴대폰 인증을 쓰지 않는다고 알려 준 경우에만 폼 위에 사전 안내를 더한다(해지 재인증은 발송 응답으로만 안내).
  // 발송 응답이 설정보다 우선한다. 발송이 성공해(sent) 인증번호 입력 단계에 들어서면 사전 안내를 걷고, 이후 설정이 바뀌어도 다시 띄우지 않는다.
  // 폼은 설정 값으로 숨기지 않는다(설정이 복구돼도 기존 계정의 로그인·해지 재인증이 막히지 않게). 발송 응답이 SMS_UNAVAILABLE이면 안내로 바꾼다.
  const phoneAccount = useApproverPhoneAccountAvailability();

  useEffect(() => {
    if (!sent) return;
    const timer = setInterval(() => {
      setExpiresIn((value) => Math.max(0, value - 1));
      setResendIn((value) => Math.max(0, value - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [sent]);

  function failure(caught: unknown, fallback: string) {
    if (caught instanceof ApiError && caught.status === 429) {
      setRateLimit(caught.retryAfterSeconds ?? 60);
    }
    return describeVisitError(caught, fallback);
  }

  // 발송 요청은 검증을 마친 번호(입력 문자열)를 변수로 받는다. 응답을 기다리는 동안 입력란이 바뀌어도
  // 안내 화면의 다시 시도는 실패한 요청의 번호(send.variables)만 쓴다.
  const send = useMutation({
    mutationFn: (requestedPhone: string) =>
      sendApproverOtp({
        purpose,
        phone: requestedPhone.replace(/-/g, ""),
        linkToken: linkToken ?? null,
      }),
    onSuccess: (result, requestedPhone) => {
      // 인증 확인도 실제로 문자를 보낸 번호로 하도록 입력란을 맞춘다.
      setPhone(requestedPhone);
      setSent(true);
      setExpiresIn(result.expiresInSeconds);
      setResendIn(result.resendAfterSeconds);
      setAttemptsLeft(OTP_MAX_ATTEMPTS);
      setCode("");
      setFormError(undefined);
      setCodeError(undefined);
      setRateLimit(undefined);
      setSmsUnavailable(false);
    },
    onError: (caught) => {
      if (caught instanceof ApiError && caught.code === "SMS_UNAVAILABLE") {
        setSmsUnavailable(true);
        return;
      }
      // 안내 화면에서 다시 시도했다가 다른 오류가 나면 입력값이 남은 폼으로 돌아가 그 오류를 보여준다.
      setSmsUnavailable(false);
      const mapped = fieldErrorMap(caught);
      if (mapped.phone) setPhoneError(mapped.phone);
      setFormError(failure(caught, "인증번호를 보내지 못했습니다. 다시 시도해 주세요."));
    },
  });

  const verify = useMutation({
    mutationFn: () =>
      verifyApproverOtp({
        purpose,
        phone: phone.replace(/-/g, ""),
        code,
        linkToken: linkToken ?? null,
        acknowledgedNoticeVersion: purpose === "CLAIM" ? (noticeVersion ?? null) : null,
      }),
    onSuccess: onVerified,
    onError: (caught) => {
      if (caught instanceof ApiError && caught.code === "VERIFICATION_CODE_INVALID") {
        setAttemptsLeft((value) => Math.max(0, value - 1));
      }
      setFormError(failure(caught, "인증번호를 확인하지 못했습니다. 다시 시도해 주세요."));
    },
  });

  function sendCode() {
    setFormError(undefined);
    if (!/^01\d{8,9}$/.test(phone.replace(/-/g, ""))) {
      setPhoneError("휴대폰 번호를 숫자로 정확히 입력해 주세요.");
      return;
    }
    setPhoneError(undefined);
    send.mutate(phone);
  }

  function submit() {
    setFormError(undefined);
    if (!new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code)) {
      setCodeError(`인증번호 ${OTP_LENGTH}자리를 입력해 주세요.`);
      return;
    }
    setCodeError(undefined);
    if (purpose === "CLAIM" && !noticeVersion) {
      setFormError("개인정보 안내를 불러오지 못했습니다. 링크 화면을 새로 열어 주세요.");
      return;
    }
    verify.mutate();
  }

  if (smsUnavailable) {
    // 막다른 화면이 되지 않도록 같은 입력값으로 발송을 다시 시도할 수 있게 한다. 다시 실패하면 같은 안내를 유지한다.
    return (
      <PhoneAccountUnavailable
        purpose={purpose}
        linkToken={linkToken}
        onRetry={() => {
          if (send.variables !== undefined) send.mutate(send.variables);
        }}
        isRetrying={send.isPending}
      />
    );
  }

  const blocked = attemptsLeft <= 0 || (rateLimit !== undefined && rateLimit > 0);

  return (
    <div className="flex flex-col gap-4">
      {phoneAccount === "unavailable" && purpose !== "REAUTH" && !sent ? (
        <PhoneAccountUnavailable purpose={purpose} linkToken={linkToken} />
      ) : null}
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <TextField
          label="휴대폰 번호"
          kind="tel"
          value={phone}
          onValueChange={setPhone}
          // 발송 요청이 진행되는 동안에는 번호를 바꿀 수 없다. 요청한 번호와 화면의 번호가 항상 같게 유지된다.
          readOnly={send.isPending}
          error={phoneError}
          actionLabel={sent ? "재발송" : "인증번호 받기"}
          onAction={sendCode}
          isActionDisabled={send.isPending || (sent && resendIn > 0)}
          timerText={sent && resendIn > 0 ? `${resendIn}초 뒤 재발송` : undefined}
        />
        {sent ? (
          <TextField
            label="인증번호 6자리"
            value={code}
            inputMode="numeric"
            maxLength={OTP_LENGTH}
            onValueChange={(value) => setCode(value.replace(/\D/g, ""))}
            error={codeError}
            timerText={expiresIn > 0 ? formatRemaining(expiresIn) : "유효 시간이 지났습니다"}
            hint={`남은 입력 횟수 ${attemptsLeft}회`}
          />
        ) : null}
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        {rateLimit !== undefined ? (
          <FormNotice>
            요청이 많아 잠시 뒤 다시 시도할 수 있습니다. 약 {rateLimit}초 뒤에 시도해 주세요.
          </FormNotice>
        ) : null}
        {attemptsLeft <= 0 ? (
          <FormNotice>입력 횟수를 모두 사용했습니다. 인증번호를 다시 받아 주세요.</FormNotice>
        ) : null}
        {sent ? (
          <div>
            <Button
              type="submit"
              isLoading={verify.isPending}
              disabled={blocked && attemptsLeft <= 0}
            >
              {submitLabel}
            </Button>
          </div>
        ) : null}
      </form>
    </div>
  );
}
