"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/shared/api/client";
import { getStepUpHandler } from "@/shared/api/auth-events";
import { describeAuthError, isApiCode } from "@/shared/lib/api-messages";
import { isWriteOutcomeUnknown, withWriteReference } from "@/shared/lib/write-outcome";
import {
  readTabPrincipalEpoch,
  subscribeTabPrincipalEpoch,
} from "@/shared/session/session-principal";
import { fetchMe, linkKakaoLoginMethod, mergeKakaoAccount } from "../api/account.api";
import {
  ACCOUNT_MERGE_COPY,
  KAKAO_LINK_COPY,
  describeKakaoTaken,
  clearStoredKakaoMergeConsent,
  readKakaoMergeOffer,
} from "../model/account-merge";
import type { KakaoMergeOffer } from "../model/account-merge";

type Status = "working" | "done" | "failed";

/**
 * 카카오 인증 결과로 연결하고, 서버가 되물으면 그 응답의 일회용 토큰으로만 합치기에 동의한다.
 * 합치기 요청은 사용자가 누른 때만 보내며, 결과를 모르면 다시 보내지 않고 로그인 방식을 다시 읽어 확인한다.
 */
export function useKakaoLink(code: string | null, state: string | null, hasError: boolean) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>(code && state && !hasError ? "working" : "failed");
  const [message, setMessage] = useState(KAKAO_LINK_COPY.failed);
  const [offer, setOffer] = useState<KakaoMergeOffer | null>(null);
  const [notice, setNotice] = useState<string>();
  const [isMerging, setIsMerging] = useState(false);
  const started = useRef(false);
  const isSending = useRef(false);
  // 기다리는 동안 동의가 버려졌는지 바로 알 수 있게 지금 유효한 제안을 함께 둔다.
  const activeOffer = useRef<KakaoMergeOffer | null>(null);

  const showOffer = useCallback((next: KakaoMergeOffer | null) => {
    activeOffer.current = next;
    setOffer(next);
    setNotice(undefined);
  }, []);

  const finish = useCallback(
    (next: "done" | "failed", text: string = KAKAO_LINK_COPY.failed) => {
      showOffer(null);
      setMessage(text);
      setStatus(next);
      if (next === "done") void queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
    },
    [queryClient, showOffer],
  );

  /** 로그인 방식을 다시 읽어 이미 연결됐는지 본다. */
  const settleFromList = useCallback(
    async (isSameMember: (userId: number) => boolean, notLinked: string) => {
      const me = await fetchMe().catch(() => null);
      if (me === null) finish("failed", KAKAO_LINK_COPY.unknown);
      else if (!isSameMember(me.userId)) finish("failed", ACCOUNT_MERGE_COPY.memberChanged);
      else if (me.loginMethods.includes("KAKAO")) finish("done");
      else finish("failed", notLinked);
    },
    [finish],
  );

  useEffect(() => {
    clearStoredKakaoMergeConsent();
    const unsubscribe = subscribeTabPrincipalEpoch("member", () => {
      if (activeOffer.current) finish("failed", ACCOUNT_MERGE_COPY.memberChanged);
    });
    return () => {
      unsubscribe();
      activeOffer.current = null;
    };
  }, [finish]);

  useEffect(() => {
    if (!code || !state || hasError || started.current) return;
    started.current = true;
    window.history.replaceState(null, "", "/settings/login-methods/kakao-callback");
    const epoch = readTabPrincipalEpoch("member");
    const isSameSession = () => readTabPrincipalEpoch("member") === epoch;
    void (async () => {
      try {
        await linkKakaoLoginMethod({ code, state });
        finish("done");
      } catch (caught) {
        const next = readKakaoMergeOffer(caught);
        if (next) {
          const me = await fetchMe().catch(() => null);
          if (me === null) finish("failed", KAKAO_LINK_COPY.restart);
          else if (!isSameSession()) finish("failed", ACCOUNT_MERGE_COPY.memberChanged);
          else {
            finish("failed", KAKAO_LINK_COPY.consentNeeded);
            showOffer({ ...next, userId: me.userId });
          }
        } else if (isWriteOutcomeUnknown(caught)) {
          await settleFromList(isSameSession, withWriteReference(KAKAO_LINK_COPY.unknown, caught));
        } else if (isApiCode(caught, "KAKAO_ALREADY_LINKED")) {
          finish("failed", describeKakaoTaken(caught));
        } else {
          finish("failed", describeAuthError(caught, KAKAO_LINK_COPY.failed));
        }
      }
    })();
  }, [code, state, hasError, finish, settleFromList, showOffer]);

  /** 동의를 물어본 회원이 그대로일 때만 참이다. 확인하지 못하면 보내지 않고 창을 그대로 둔다. */
  async function isStillAskedMember(current: KakaoMergeOffer): Promise<boolean> {
    const me = await fetchMe().catch(() => null);
    if (activeOffer.current !== current) return false;
    if (me === null) setNotice(ACCOUNT_MERGE_COPY.memberUnknown);
    else if (me.userId !== current.userId) finish("failed", ACCOUNT_MERGE_COPY.memberChanged);
    return me?.userId === current.userId;
  }

  async function settleMergeFailure(current: KakaoMergeOffer, caught: unknown) {
    // 토큰은 한 번만 쓸 수 있으므로 거절되거나 결과를 모르면 버린다.
    showOffer(null);
    const isAskedMember = (userId: number) => userId === current.userId;
    if (isWriteOutcomeUnknown(caught)) {
      await settleFromList(isAskedMember, withWriteReference(KAKAO_LINK_COPY.unknown, caught));
    } else if (isApiCode(caught, "TOKEN_INVALID")) {
      await settleFromList(isAskedMember, KAKAO_LINK_COPY.restart);
    } else if (isApiCode(caught, "TOKEN_EXPIRED")) {
      finish("failed", KAKAO_LINK_COPY.expired);
    } else if (isApiCode(caught, "KAKAO_ALREADY_LINKED")) {
      finish("failed", describeKakaoTaken(caught));
    } else {
      finish("failed", describeAuthError(caught, KAKAO_LINK_COPY.restart));
    }
  }

  async function sendConsent(current: KakaoMergeOffer) {
    for (const isAfterStepUp of [false, true]) {
      if (!(await isStillAskedMember(current))) return;
      if (isAfterStepUp && new Date().getTime() >= current.expiresAt) {
        finish("failed", KAKAO_LINK_COPY.expired);
        return;
      }
      try {
        await mergeKakaoAccount(current.ticket);
        if (activeOffer.current === current) finish("done");
        return;
      } catch (caught) {
        if (activeOffer.current !== current) return;
        if (!(caught instanceof ApiError && caught.isStepUpRequired)) {
          await settleMergeFailure(current, caught);
          return;
        }
        // 재인증이 끝난 거절에서는 토큰이 쓰이지 않는다. 본인 확인 뒤 같은 토큰으로 한 번만 이어서 보낸다.
        const isConfirmed = !isAfterStepUp && (await getStepUpHandler()?.()) === true;
        if (activeOffer.current !== current) return;
        if (!isConfirmed) {
          setNotice(ACCOUNT_MERGE_COPY.stepUpNeeded);
          return;
        }
      }
    }
  }

  async function confirmMerge() {
    const current = activeOffer.current;
    if (current === null || isSending.current) return;
    isSending.current = true;
    setIsMerging(true);
    setNotice(undefined);
    try {
      await sendConsent(current);
    } finally {
      isSending.current = false;
      setIsMerging(false);
    }
  }

  return {
    status,
    message,
    mergeAccount: offer?.account ?? null,
    notice,
    isMerging,
    confirmMerge,
    cancelMerge: () => {
      // 이미 보낸 요청은 거둘 수 없으므로 결과가 올 때까지 창을 닫지 않는다.
      if (!isSending.current) showOffer(null);
    },
  };
}
