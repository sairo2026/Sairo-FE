"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { normalizeLinkToken } from "@/shared/lib/link-token";
import { useEffect, useId, useRef, useState } from "react";
import { useApproverConditions, useApproverRequests } from "../hooks/approver-queries";
import { takeDocumentFragmentToken } from "../lib/document-fragment-token";
import { ApproverOtpForm } from "./approver-otp";
import { ApproverPrivacyNotice } from "./approver-privacy-notice";

export function ApproverLoginScreen({ token }: { token?: string }) {
  const normalized = normalizeLinkToken(token);
  return <ApproverLoginWorkspace key={normalized ?? "login"} token={normalized} />;
}

export function ApproverLoginFromFragment() {
  const [token, setToken] = useState<string | null>();
  const parsedToken = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    // StrictMode가 효과를 다시 실행해도 같은 화면에서 처음 읽은 결과를 유지한다.
    if (parsedToken.current === undefined) {
      parsedToken.current = takeDocumentFragmentToken("/approver/account/login");
    }
    const token = parsedToken.current;
    let active = true;
    queueMicrotask(() => {
      if (active) setToken(token);
    });
    return () => {
      active = false;
    };
  }, []);

  if (token === undefined) {
    return <p role="status">승인자 계정 화면 확인 중</p>;
  }

  return <ApproverLoginScreen token={token ?? undefined} />;
}

function ApproverLoginWorkspace({ token: normalized }: { token: string | null }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const base = { token: normalized ?? "", scope: useId() };
  const enabled = normalized !== null;
  const conditions = useApproverConditions(base, enabled);
  const requests = useApproverRequests(base, enabled);
  const noticeVersion =
    conditions.data?.privacyNotice.noticeVersion ?? requests.data?.privacyNotice.noticeVersion;
  const isClaim = enabled;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={isClaim ? "번호 인증으로 계정 만들기" : "번호 인증 로그인"}
        description="여러 매물의 링크와 신청·확정 일정을 한 화면에서 관리할 수 있습니다."
      />
      <FormNotice>
        계정은 선택 기능이며 링크만으로도 계속 사용할 수 있습니다. 계정에는 휴대폰 번호의 해시와
        마지막 네 자리만 저장하고 이름, 이메일, 비밀번호는 받지 않습니다.
        {isClaim ? " 링크의 출입승인에 등록된 번호와 같아야 인증할 수 있습니다." : ""}
      </FormNotice>
      {/* 휴대폰 번호를 입력하기 전에 수집 안내를 먼저 보여 준다. */}
      <ApproverPrivacyNotice retentionDays={conditions.data?.privacyNotice.retentionDays} />
      <Card>
        <ApproverOtpForm
          purpose={isClaim ? "CLAIM" : "LOGIN"}
          linkToken={normalized}
          noticeVersion={noticeVersion}
          submitLabel={isClaim ? "인증하고 계정 만들기" : "로그인"}
          onVerified={() => {
            queryClient.clear();
            router.push("/approver/account");
          }}
        />
      </Card>
    </div>
  );
}
