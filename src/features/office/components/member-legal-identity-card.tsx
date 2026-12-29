"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { LEGAL_IDENTITIES } from "@/lib/api/contracts/member-legal-identity.schema";
import type {
  LegalIdentity,
  MembershipDetailWithIdentity,
} from "@/lib/api/contracts/member-legal-identity.schema";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList, MutedNote, StatusBadge } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { isApiCode } from "@/shared/lib/api-messages";
import { formatSeoulDateTime } from "@/shared/lib/format";
import {
  blockHeldKeyRepeat,
  describeWriteOutcomeUnknown,
  isWriteOutcomeUnknown,
} from "@/shared/lib/write-outcome";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { recordLegalIdentity } from "../api/legal-identity.api";
import { officeKeys } from "../hooks/office-queries";
import { describeOfficeError } from "../model/messages";

const IDENTITY_LABEL: Record<LegalIdentity, string> = {
  NOT_ASSISTANT: "중개보조원 아님",
  ASSISTANT: "중개보조원",
  UNCONFIRMED: "아직 확인하지 못함",
};

const CHOICES: LegalIdentity[] = ["NOT_ASSISTANT", "ASSISTANT", "UNCONFIRMED"];

/** 서버는 계정 권한과 어긋나는 신분을 받지 않는다. 보내기 전에 이유와 다음 행동을 알린다. */
function mismatchMessage(role: string, identity: LegalIdentity | ""): string | undefined {
  if (identity === "ASSISTANT" && role !== "DEPUTY") {
    return "이 직원은 고객·매물·계약을 모두 쓰는 계정이라 중개보조원으로 기록할 수 없습니다. 계정 권한을 바꿔야 하면 고객지원에 문의해 주세요.";
  }
  if (identity === "NOT_ASSISTANT" && role !== "AGENT") {
    return "이 직원은 본인 업무만 쓰는 중개보조원 계정이라 이 값으로 기록할 수 없습니다. 계정 권한을 바꿔야 하면 고객지원에 문의해 주세요.";
  }
  return undefined;
}

function describeRecordError(error: unknown): string {
  if (isWriteOutcomeUnknown(error)) {
    return describeWriteOutcomeUnknown("이 화면의 '대표 확인'", error);
  }
  if (isApiCode(error, "LEGAL_IDENTITY_ROLE_MISMATCH")) {
    return "그사이 직원의 계정 권한이 바뀌어 기록하지 못했습니다. 최신 내용을 확인하고 다시 골라 주세요.";
  }
  if (isApiCode(error, "VERSION_CONFLICT")) {
    return "그사이 구성원 정보가 바뀌었습니다. 최신 내용을 불러왔으니 확인하고 다시 저장해 주세요.";
  }
  return describeOfficeError(error, "법적 신분을 기록하지 못했습니다. 다시 시도해 주세요.");
}

/** 대표가 직원의 법적 신분을 확인해 기록한다. 선택 사항이며 기록하지 않아도 직원의 이용은 막히지 않는다. */
export function MemberLegalIdentityCard({ detail }: { detail: MembershipDetailWithIdentity }) {
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const [choice, setChoice] = useState<LegalIdentity | "">("");
  const [isConfirmed, setIsConfirmed] = useState(false);
  const [seenVersion, setSeenVersion] = useState(detail.version);
  const [notice, setNotice] = useState<string>();
  const saving = useRef(false);

  const mutation = useMutation({
    retry: false,
    mutationFn: recordLegalIdentity,
    onSuccess: () => {
      setChoice("");
      setNotice("법적 신분을 기록했습니다.");
    },
    // 실패해도 서버의 현재 기록과 버전을 다시 읽어, 결과를 모르는 저장도 이 화면에서 확인하게 한다.
    onSettled: async () => {
      setIsConfirmed(false);
      await queryClient.invalidateQueries({ queryKey: officeKeys.memberships });
      saving.current = false;
    },
  });

  if (detail.role === "OWNER" || detail.legalIdentityNeedsConfirmation === undefined) return null;

  const recorded = detail.legalIdentity ?? null;
  const isRecorded = recorded !== null && recorded !== "UNCONFIRMED";
  const canRecord = !isReadOnly && detail.status === "APPROVED";
  const mismatch = mismatchMessage(detail.role, choice);
  // 아직 확인하지 못함은 이미 남긴 기록을 되돌릴 때만 쓴다.
  const options = CHOICES.filter(
    (value) => value !== recorded && (value !== "UNCONFIRMED" || isRecorded),
  ).map((value) => ({ value, label: IDENTITY_LABEL[value] }));

  // 다시 읽은 정보가 바뀌었으면 앞서 한 확인은 쓰지 않는다. 결과를 모르던 저장이 실제로 됐을 때를 포함한다.
  if (seenVersion !== detail.version) {
    setSeenVersion(detail.version);
    setIsConfirmed(false);
  }
  // 선택지에서 사라진 값이 남으면 화면에 보이지 않는 값으로 저장될 수 있다.
  if (choice !== "" && !options.some((option) => option.value === choice)) {
    setChoice("");
    setIsConfirmed(false);
  }

  function submit() {
    if (choice === "" || !isConfirmed || mismatch || !canRecord || saving.current) return;
    saving.current = true;
    setNotice(undefined);
    mutation.mutate({
      officeId: detail.officeId,
      membershipId: detail.membershipId,
      version: detail.version,
      legalIdentity: choice,
    });
  }

  return (
    <Card title="법적 신분 확인">
      <div className="flex flex-col gap-4">
        <DetailList
          items={[
            {
              label: "대표 확인",
              value: (
                <StatusBadge
                  tone={isRecorded ? "green" : "amber"}
                  label={isRecorded ? IDENTITY_LABEL[recorded] : "확인 필요"}
                />
              ),
            },
            {
              label: "확인 시각",
              value:
                isRecorded && detail.legalIdentityConfirmedAt
                  ? formatSeoulDateTime(detail.legalIdentityConfirmedAt)
                  : "-",
            },
          ]}
        />
        <MutedNote>
          중개보조원이 방문을 맡으면 고객에게 그 신분을 알려야 해서 대표의 확인이 필요합니다.
          중개보조원으로 기록한 직원만 고객이 받는 방문 안내에 신분이 표시됩니다. 기록하지 않아도
          직원은 지금처럼 일할 수 있고, 사이로가 자격을 인증하지는 않습니다.
        </MutedNote>
        {notice ? <FormNotice>{notice}</FormNotice> : null}
        {mutation.isError ? <FormAlert>{describeRecordError(mutation.error)}</FormAlert> : null}
        {canRecord ? (
          <>
            <SelectField
              label="확인한 법적 신분"
              value={choice}
              placeholder="선택해 주세요."
              options={options}
              disabled={mutation.isPending}
              onValueChange={(value) => {
                setChoice(LEGAL_IDENTITIES.find((item) => item === value) ?? "");
                setIsConfirmed(false);
                setNotice(undefined);
              }}
              error={mismatch}
            />
            {choice !== "" && !mismatch ? (
              <Checkbox
                label="대표인 제가 직접 확인한 내용입니다."
                checked={isConfirmed}
                disabled={mutation.isPending}
                onCheckedChange={setIsConfirmed}
              />
            ) : null}
            <div>
              <Button
                variant="outlined"
                isLoading={mutation.isPending}
                disabled={choice === "" || !isConfirmed || mismatch !== undefined}
                onClick={submit}
                onKeyDown={blockHeldKeyRepeat}
              >
                확인 내용 저장
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </Card>
  );
}
