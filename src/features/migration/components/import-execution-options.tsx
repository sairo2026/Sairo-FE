"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useAllApprovedMemberships } from "@/shared/session/assignable-members";
import { ApiError } from "@/shared/api/api-error";
import { useImportBatches } from "../hooks/migration-queries";
import { activationKey, readActivation } from "../api/property-activation.api";
import { CONTRACT_IMPORT_COPY } from "../model/contract-import";
import { IMPORT_COPY, remainingRuns } from "../model/messages";

export function useActivationPage(batchId: number, enabled: boolean, page = 0, size = 25) {
  const { role, context } = useOfficeAccess();
  return useQuery({
    queryKey: [...activationKey(context.officeId ?? null, batchId), page, size],
    enabled:
      enabled && role === "OWNER" && context.officeId !== null && context.officeId !== undefined,
    queryFn: ({ signal }) => readActivation(batchId, page, size, signal),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export function useImportExecutionOptions(
  batchId: number,
  property: boolean,
  retry: boolean,
  enabled: boolean,
  /** 계약은 서버의 매물 활성 등록 설정과 상관없이 고른 담당자를, 고르지 않으면 실행한 사람을 담당자로 저장한다. */
  contract = false,
) {
  const batches = useImportBatches();
  const { role, canImport } = useOfficeAccess();
  const canAssign = property && role === "OWNER";
  const canPickContractManager = contract && role === "OWNER";
  const query = useActivationPage(batchId, canAssign && enabled);
  // 일부 서버는 완료 배치에서만 초안 목록을 허용한다. 실행 전 이 응답만 대표 기본 배정으로 처리한다.
  const finishedOnly =
    !retry &&
    query.error instanceof ApiError &&
    query.error.status === 409 &&
    query.error.code === "INVALID_TRANSITION";
  const [picked, setPicked] = useState<{ batchId: number; id: number }>();
  const owner = query.data?.defaultManagingMembershipId;
  const selected = picked?.batchId === batchId ? picked.id : owner;
  const historyOk = batches.isSuccess && !batches.isFetching;
  const executing = batches.data?.items.some((item) => item.status === "EXECUTING");
  const remaining = remainingRuns(batches);
  const quotaOut = !retry && typeof remaining === "number" && remaining <= 0;
  const canRun =
    enabled &&
    (role === "OWNER" || (role === "AGENT" && canImport === true)) &&
    historyOk &&
    !executing &&
    !quotaOut &&
    (!canAssign ||
      (!query.isFetching &&
        (finishedOnly ||
          (query.isSuccess && (query.data !== null || picked?.batchId !== batchId)))));
  const pickedForContract = picked?.batchId === batchId ? picked.id : undefined;
  const managingMembershipId = canPickContractManager
    ? pickedForContract
    : canAssign && (finishedOnly || (query.isSuccess && query.data)) && selected
      ? selected
      : undefined;
  const options = enabled ? (
    <>
      {batches.isError ? (
        <FormAlert>
          가져오기 이력과 실행 가능 여부를 확인하지 못했습니다.
          <Button variant="outlined" size="sm" onClick={() => void batches.refetch()}>
            이력 다시 확인
          </Button>
        </FormAlert>
      ) : !historyOk ? (
        <p role="status">가져오기 이력을 확인하고 있습니다.</p>
      ) : executing ? (
        <FormNotice>
          다른 가져오기 작업이 진행 중입니다. 완료 후 이력을 다시 확인해 주세요.
          <Button variant="outlined" size="sm" onClick={() => void batches.refetch()}>
            이력 다시 확인
          </Button>
        </FormNotice>
      ) : quotaOut ? (
        <FormAlert>{IMPORT_COPY.quotaExhausted}</FormAlert>
      ) : null}
      {canPickContractManager ? (
        <ManagerPicker
          contract
          serverDefault
          value={pickedForContract}
          disabled={!canRun}
          onChange={(id) => setPicked({ batchId, id })}
        />
      ) : null}
      {canAssign ? (
        (query.isError && !finishedOnly) || (query.data === null && picked?.batchId === batchId) ? (
          <FormAlert>
            매물 담당자 설정을 확인하지 못했습니다. 선택한 내용을 확인한 뒤 진행해 주세요.
            <Button variant="outlined" size="sm" onClick={() => void query.refetch()}>
              담당자 설정 다시 확인
            </Button>
          </FormAlert>
        ) : query.isPending ? (
          <p role="status">매물 가져오기 방식을 확인하고 있습니다.</p>
        ) : query.data || finishedOnly ? (
          <ManagerPicker
            owner={owner}
            serverDefault={finishedOnly}
            value={selected}
            disabled={!canRun}
            onChange={(id) => setPicked({ batchId, id })}
          />
        ) : (
          <FormNotice>
            가져온 매물은 임시저장됩니다. 매물 상세에서 주소와 담당자를 확인한 뒤 활성 등록해
            주세요.
          </FormNotice>
        )
      ) : null}
    </>
  ) : null;
  return { options, canRun, managingMembershipId, hasMonthlyLimit: typeof remaining === "number" };
}

function ManagerPicker({
  owner,
  serverDefault,
  value,
  disabled,
  onChange,
  contract = false,
}: {
  contract?: boolean;
  owner?: number | null;
  serverDefault: boolean;
  value?: number | null;
  disabled: boolean;
  onChange: (id: number) => void;
}) {
  const members = useAllApprovedMemberships();
  const choices = (members.data?.items ?? []).filter(
    (item) => item.role === "OWNER" || item.role === "AGENT",
  );
  const defaultId = serverDefault
    ? choices.find((item) => item.role === "OWNER")?.membershipId
    : owner;
  const displayValue = value ?? defaultId;
  return (
    <div className="grid gap-2">
      <MemberSelectField
        label={contract ? "가져올 계약의 담당자" : "가져올 매물의 기본 담당자"}
        value={displayValue === null || displayValue === undefined ? "" : String(displayValue)}
        disabled={disabled || !members.isSuccess}
        options={[
          ...(displayValue === null || displayValue === undefined
            ? [{ value: "", label: serverDefault ? "대표 (서버 기본)" : "담당자 선택" }]
            : !choices.some((m) => m.membershipId === displayValue)
              ? [
                  {
                    value: String(displayValue),
                    label: displayValue === defaultId ? "대표 (기본)" : "선택한 담당자 확인 필요",
                  },
                ]
              : []),
          ...choices.map((m) => ({
            value: String(m.membershipId),
            label: m.displayName + (m.membershipId === defaultId ? " · 대표 (기본)" : ""),
          })),
        ]}
        onValueChange={(id) => {
          if (id) onChange(Number(id));
        }}
      />
      {members.isError ? (
        <FormNotice>
          담당자 목록을 불러오지 못했습니다.
          <Button size="sm" variant="outlined" onClick={() => void members.refetch()}>
            담당자 다시 불러오기
          </Button>
        </FormNotice>
      ) : null}
      <p className="text-caption text-ink-2">
        {contract
          ? `가져온 계약을 이 담당자로 저장합니다. ${CONTRACT_IMPORT_COPY.noOfferChange}`
          : "주소와 유효한 담당자가 있는 매물은 사무소 안에서 활성 등록됩니다. 나머지는 임시저장되어 가져오기 결과에서 보완할 수 있습니다. 외부에 공개되지 않습니다."}
      </p>
    </div>
  );
}
