"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { canUseImport } from "@/shared/session/import-access";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useAllApprovedMemberships } from "@/shared/session/assignable-members";
import { ApiError } from "@/shared/api/api-error";
import { useImportBatches } from "../hooks/migration-queries";
import { activationKey, readActivation } from "../api/property-activation.api";
import { CONTRACT_IMPORT_COPY } from "../model/contract-import";
import { IMPORT_COPY, remainingRuns } from "../model/messages";

export function useActivationPage(batchId: number, enabled: boolean, page = 0, size = 25) {
  const { role, canImport, context } = useOfficeAccess();
  return useQuery({
    queryKey: [...activationKey(context.officeId ?? null, batchId), page, size],
    enabled:
      enabled &&
      canUseImport(role, canImport) &&
      context.officeId !== null &&
      context.officeId !== undefined,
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
  recovery = false,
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
  // 묶음을 받는 서버는 담당자를 보내지 않은 다시 처리에서 처음 실행의 담당자를 그대로 쓴다.
  const keepsManager = retry && batches.data?.sessions === true;
  const pickedId = picked?.batchId === batchId ? picked.id : undefined;
  const selected = pickedId ?? (keepsManager || recovery ? undefined : owner);
  const pick = (id: number | undefined) =>
    setPicked(id === undefined ? undefined : { batchId, id });
  const historyOk = batches.isSuccess && !batches.isFetching;
  const executing = batches.data?.items.some((item) => item.status === "EXECUTING");
  const remaining = remainingRuns(batches);
  const quotaOut = !retry && typeof remaining === "number" && remaining <= 0;
  const ready =
    enabled &&
    canUseImport(role, canImport) &&
    historyOk &&
    !executing &&
    !quotaOut &&
    (!canAssign ||
      (!query.isFetching &&
        (finishedOnly ||
          (query.isSuccess && (query.data !== null || picked?.batchId !== batchId)))));
  const canRun =
    ready && (!recovery || (canAssign && pickedId !== undefined && (finishedOnly || !!query.data)));
  const managingMembershipId = canPickContractManager
    ? pickedId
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
          keepsManager={keepsManager}
          value={pickedId}
          disabled={!canRun}
          onChange={pick}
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
            explicit={recovery}
            keepsManager={keepsManager}
            value={selected}
            disabled={!ready}
            onChange={pick}
          />
        ) : (
          <FormNotice>
            가져온 매물은 임시저장됩니다. 매물 상세에서 주소와 담당자를 확인한 뒤 활성 등록해
            주세요.
          </FormNotice>
        )
      ) : recovery ? (
        <FormAlert>
          이 회수본은 대표가 담당자를 직접 선택해야 합니다. 대표에게 파일과 대상 범위를 확인해
          달라고 요청하세요.
        </FormAlert>
      ) : property && role === "AGENT" ? (
        // 직원이 실행한 매물의 기본 담당자는 서버 버전에 따라 대표이거나 실행한 직원이고, 응답으로는 구분할 수 없다.
        <p className="text-caption text-ink-2">
          가져온 매물의 담당자는 대표 또는 실행한 직원으로 정해집니다. 실행한 뒤 매물 상세에서
          담당자를 확인해 주세요.
        </p>
      ) : property && role === "DEPUTY" ? (
        <p className="text-caption text-ink-2">가져온 매물의 담당자는 대표로 정해집니다.</p>
      ) : null}
    </>
  ) : null;
  return { options, canRun, managingMembershipId, hasMonthlyLimit: typeof remaining === "number" };
}

export function ManagerPicker({
  owner,
  serverDefault,
  value,
  disabled,
  onChange,
  contract = false,
  property = !contract,
  explicit = false,
  keepsManager = false,
}: {
  explicit?: boolean;
  contract?: boolean;
  /** 여러 파일 묶음에서는 매물과 계약의 담당자를 한 번에 고를 수 있다. */
  property?: boolean;
  /** 고르지 않으면 처음 실행할 때의 담당자를 그대로 쓰는 다시 처리인지. */
  keepsManager?: boolean;
  owner?: number | null;
  serverDefault: boolean;
  value?: number | null;
  disabled: boolean;
  onChange: (id: number | undefined) => void;
}) {
  const members = useAllApprovedMemberships();
  const choices = (members.data?.items ?? []).filter(
    (item) => item.role === "OWNER" || item.role === "AGENT",
  );
  const defaultId =
    keepsManager || explicit
      ? undefined
      : serverDefault
        ? choices.find((item) => item.role === "OWNER")?.membershipId
        : owner;
  const displayValue = value ?? defaultId;
  return (
    <div className="grid gap-2">
      {explicit ? (
        <FormNotice>
          회수본에서 담당자를 확인하지 못한 매물이 있습니다. 이름만으로 연결하지 않습니다. 이번
          실행에서 배정할 담당자를 직접 선택하세요. 매물별로 다르게 배정해야 하면 실행 전에 파일과
          범위를 확인하세요.
        </FormNotice>
      ) : null}
      <MemberSelectField
        label={
          contract
            ? property
              ? "가져올 매물과 계약의 담당자"
              : "가져올 계약의 담당자"
            : "가져올 매물의 기본 담당자"
        }
        value={displayValue === null || displayValue === undefined ? "" : String(displayValue)}
        disabled={disabled || !members.isSuccess}
        options={[
          ...(keepsManager ? [{ value: "", label: "처음 실행할 때의 담당자" }] : []),
          ...(explicit ? [{ value: "", label: "담당자 직접 선택" }] : []),
          ...(displayValue === null || displayValue === undefined
            ? keepsManager || explicit
              ? []
              : [{ value: "", label: serverDefault ? "대표 (서버 기본)" : "담당자 선택" }]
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
          else if (keepsManager || explicit) onChange(undefined);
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
      {keepsManager ? (
        <p className="text-caption text-ink-2">
          고르지 않으면 처음 실행할 때의 담당자를 그대로 씁니다. 그 사람이 더는 담당할 수 없으면
          다시 처리한 사람이 담당합니다.
        </p>
      ) : null}
      {contract ? (
        <p className="text-caption text-ink-2">
          {keepsManager ? "" : "가져온 계약을 이 담당자로 저장합니다. "}
          {CONTRACT_IMPORT_COPY.noOfferChange}
        </p>
      ) : null}
      {property ? (
        <p className="text-caption text-ink-2">
          주소와 유효한 담당자가 있는 매물은 사무소 안에서 활성 등록됩니다. 나머지는 임시저장되어
          가져오기 결과에서 보완할 수 있습니다. 외부에 공개되지 않습니다.
        </p>
      ) : null}
    </div>
  );
}
