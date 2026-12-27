"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { ApproverPropertyLinkStatusResponse } from "@/lib/api/contracts/visit.schema";
import { ApiError } from "@/shared/api/client";
import { issueApproverLink, reissueApproverLink } from "../api/visit.api";
import type { IssuedLink } from "../components/issued-link-dialog";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { describeLinkIssueOutcomeUnknown, describeVisitError } from "../model/messages";
import { visitKeys } from "./visit-queries";

export function approverLinkActions(status: ApproverPropertyLinkStatusResponse | undefined) {
  const id = status?.linkId ?? 0;

  return {
    canIssue: status?.hasActiveLink === false && status.reissueAllowed !== true,
    reissueLinkId:
      status?.reissueAllowed === true && Number.isSafeInteger(id) && id > 0 ? id : null,
  };
}

export function useApproverLinkIssue(propertyId: number, approvalId: number) {
  const queryClient = useQueryClient();
  const [issued, setIssued] = useState<IssuedLink | null>(null);
  const [error, setError] = useState<string>();
  const inFlight = useRef(false);

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: visitKeys.approverLink(propertyId, approvalId) });

  const mutation = useMutation({
    retry: false,
    mutationFn: async (expectedLinkId: number | null) => {
      const result =
        expectedLinkId === null
          ? await issueApproverLink(propertyId, approvalId)
          : await reissueApproverLink(propertyId, approvalId, expectedLinkId);
      // The response links are only available in the issuing dialog.
      setIssued({ publicUrl: result.publicUrl, expiresAt: result.expiresAt });
    },
    onSuccess: refresh,
    onError: async (caught, expectedLinkId) => {
      if (isWriteOutcomeUnknown(caught)) {
        setError(describeLinkIssueOutcomeUnknown(expectedLinkId !== null, caught));
        await refresh();
      } else if (caught instanceof ApiError && caught.status === 409) {
        setError(
          expectedLinkId === null
            ? describeVisitError(caught, "링크를 발급하지 못했습니다.")
            : "링크 상태가 바뀌었습니다. 최신 상태를 확인한 뒤 다시 진행해 주세요.",
        );
        await refresh();
      } else {
        setError(describeVisitError(caught, "링크를 발급하지 못했습니다."));
      }
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  function submit(expectedLinkId: number | null) {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(undefined);
    setIssued(null);
    mutation.mutate(expectedLinkId);
  }

  return {
    issued,
    closeIssued: () => setIssued(null),
    error,
    isPending: mutation.isPending,
    refresh,
    submit,
  };
}
