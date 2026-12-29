"use client";

import { useQuery } from "@tanstack/react-query";
import type { MeResponse } from "@/lib/api/contracts/auth.schema";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { accountQueryKey, fetchAccountAgreements } from "@/shared/consent/consent.api";

const EMAIL_POLL_MS = 15_000;

const hasVerifiedEmail = (me: MeResponse) => me.loginMethods.includes("EMAIL") && me.emailVerified;

/**
 * 신청 확정과 결제 동의는 인증된 로그인 이메일이 있어야 서버가 받는다. 카카오로만 가입한 대표가
 * 내용을 다 읽고 마지막 단추에서 막히지 않도록 먼저 알리고 인증 화면으로 보낸다.
 */
export function PaymentEmailNotice() {
  const me = useQuery({
    queryKey: accountQueryKey,
    queryFn: fetchAccountAgreements,
    // 인증은 메일에서 연 다른 탭에서 끝난다. 이 화면으로 돌아오면 안내가 사라져야 한다.
    refetchOnWindowFocus: "always",
    refetchInterval: (query) =>
      query.state.data && !hasVerifiedEmail(query.state.data) ? EMAIL_POLL_MS : false,
  });
  if (!me.data || hasVerifiedEmail(me.data)) return null;
  return (
    <div className="flex flex-col items-start gap-3">
      <FormAlert variant="notice">
        신청을 확정하려면 결제 안내를 받을 이메일을 먼저 인증해야 합니다. 인증 메일의 링크는 지금
        로그인한 이 브라우저에서 열어 주세요. 인증을 마치고 이 화면으로 돌아오면 이어서 진행할 수
        있습니다.
      </FormAlert>
      <SecondaryLink href="/settings/login-methods" size="sm">
        이메일 인증하기
      </SecondaryLink>
    </div>
  );
}
