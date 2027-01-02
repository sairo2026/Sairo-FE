"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ApiError } from "@/shared/api/api-error";
import { createRequestId } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { Modal } from "@/shared/components/ui/modal";
import { Checkbox, RadioGroup, SelectField } from "@/shared/components/ui/select-field";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import {
  BULK_LIST_BLOCKED,
  bulkJobKindLabel,
  bulkJobUnit,
  describeBulkItemReason,
  describeBulkJobError,
  describeBulkJobPreviewError,
} from "./bulk-job-copy";
import { BulkJobPanel } from "./bulk-job-panel";
import { BulkTargetNames } from "./bulk-target-names";
import { BULK_JOB_MAX_ITEMS, createBulkJob } from "./bulk-jobs.api";
import type { BulkJobKind, BulkJobRequest, BulkJobSelection } from "./bulk-jobs.api";
import { bulkJobKeys, rememberBulkJobRequest, useBulkJobPreview } from "./use-bulk-jobs";

export type BulkTarget = { id: number; name: string; version: number };

type Scope = "ITEMS" | "FILTER";

export type BulkJobDialogProps = {
  kind: BulkJobKind;
  /** 화면에서 고른 대상. 화면이 본 version을 그대로 보내 그사이 바뀐 대상을 덮어쓰지 않는다. */
  selected: readonly BulkTarget[];
  /** 목록에서 고른 전체 수. 이 작업의 대상이 아니어서 selected에서 빠진 항목이 있으면 알린다. */
  pickedCount?: number;
  /** 지금 적용된 목록 조건. 서버 작업이 받지 못하는 조건으로 좁힌 목록이면 null이고, 직접 고른 항목만 처리한다. */
  filter: { selection: Extract<BulkJobSelection, { type: "FILTER" }>; conditions: string[] } | null;
  /** PROPERTY_CATEGORY에서 고를 카테고리 */
  categories?: ReadonlyArray<{ categoryId: number; name: string }>;
  /** 카테고리를 불러오지 못했을 때만 준다. */
  onRetryCategories?: () => void;
  /** 목록 조회가 거부된 동안에는 새로 시작하지 않는다. */
  isBlocked?: boolean;
  /** 서버가 작업을 만들었을 때. 화면이 선택을 비우는 데 쓴다. */
  onStarted?: () => void;
  onClose: () => void;
};

/** 대상 범위와 바꿀 값을 고르고, 저장하지 않고 센 건수를 확인한 뒤 서버 작업을 만든다. */
export function BulkJobDialog({
  kind,
  selected,
  pickedCount = selected.length,
  filter,
  categories = [],
  onRetryCategories,
  isBlocked = false,
  onStarted,
  onClose,
}: BulkJobDialogProps) {
  const client = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const members = useAssignableMembers();
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  const canSendSelected = selected.length > 0 && selected.length <= BULK_JOB_MAX_ITEMS;
  // 고른 항목을 보낼 수 없어도 전체로 넓히지 않는다. 전체는 사용자가 조건과 건수를 보고 직접 고른다.
  const [scope, setScope] = useState<Scope | null>(canSendSelected ? "ITEMS" : null);
  const [manager, setManager] = useState("");
  const [category, setCategory] = useState("");
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const [isUnresolved, setIsUnresolved] = useState(false);
  const sending = useRef(false);
  /** 같은 내용을 다시 보내면 같은 키를 써서 작업이 두 번 만들어지지 않게 한다. */
  const attempt = useRef<{ body: string; key: string } | null>(null);

  const isAssign = kind === "PROPERTY_ASSIGN" || kind === "CUSTOMER_ASSIGN";
  const isReady = isAssign ? manager !== "" : kind === "PROPERTY_CATEGORY" ? category !== "" : true;
  const selection: BulkJobSelection | undefined =
    scope === "ITEMS"
      ? { type: "ITEMS", items: selected.map(({ id, version }) => ({ id, version })) }
      : scope === "FILTER"
        ? filter?.selection
        : undefined;
  const request: BulkJobRequest | null =
    isReady && selection
      ? {
          kind,
          selection,
          ...(manager !== "" ? { managingMembershipId: Number(manager) } : {}),
          ...(kind === "PROPERTY_CATEGORY" ? { categoryId: Number(category) } : {}),
          ...(kind === "PROPERTY_ASSIGN" && onlyUnassigned ? { onlyUnassigned: true } : {}),
        }
      : null;
  const preview = useBulkJobPreview(jobId === null ? request : null);
  const create = useMutation({
    mutationFn: ({ body, key }: { body: BulkJobRequest; key: string }) => createBulkJob(body, key),
    onSuccess: (job, { body }) => {
      if (readTabPrincipalEpoch("member") !== epoch) {
        onClose();
        return;
      }
      client.setQueryData(bulkJobKeys.detail(job.jobId), job);
      rememberBulkJobRequest(client, job.jobId, body);
      setJobId(job.jobId);
      onStarted?.();
      void client.invalidateQueries({ queryKey: bulkJobKeys.list });
    },
    onError: (error) => {
      if (readTabPrincipalEpoch("member") !== epoch) return;
      if (isWriteOutcomeUnknown(error)) {
        // 작업이 만들어졌을 수 있으므로 최근 일괄 작업에서 볼 수 있게 다시 읽는다.
        setIsUnresolved(true);
        void client.invalidateQueries({ queryKey: bulkJobKeys.list });
      } else if (error instanceof ApiError && error.status === 400) {
        setIsUnresolved(false);
      }
    },
    onSettled: () => {
      sending.current = false;
    },
  });

  const label = bulkJobKindLabel(kind);
  const unit = bulkJobUnit(kind);
  if (jobId !== null) {
    return (
      <Modal
        key="progress"
        size="form"
        isOpen
        title={label}
        onClose={onClose}
        footer={<Button onClick={onClose}>닫기</Button>}
      >
        <BulkJobPanel jobId={jobId} isBlocked={isBlocked} />
      </Modal>
    );
  }

  const total = preview.data?.total ?? 0;
  const ready = preview.data?.breakdown.find((item) => item.reason === "READY")?.count;
  const blocked = (preview.data?.breakdown ?? []).filter(
    (item) => item.reason !== "READY" && item.count > 0,
  );
  const canStart =
    !isReadOnly &&
    !isBlocked &&
    request !== null &&
    preview.isSuccess &&
    !preview.isFetching &&
    (ready ?? total) > 0;
  const count = (value: number) => `${value.toLocaleString("ko-KR")}${unit}`;

  function start() {
    if (!canStart || !request || sending.current) return;
    if (readTabPrincipalEpoch("member") !== epoch) {
      onClose();
      return;
    }
    sending.current = true;
    const body = JSON.stringify(request);
    if (attempt.current?.body !== body) attempt.current = { body, key: createRequestId() };
    create.mutate({ body: request, key: attempt.current.key });
  }

  return (
    <Modal
      key="confirm"
      size="form"
      isOpen
      title={label}
      onClose={() => {
        if (!create.isPending) onClose();
      }}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={create.isPending}>
            취소
          </Button>
          <Button isLoading={create.isPending} disabled={!canStart} onClick={start}>
            {preview.isSuccess && canStart ? `${count(ready ?? total)} 시작` : "시작"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {isBlocked ? <FormAlert>{BULK_LIST_BLOCKED}</FormAlert> : null}
        <div className="flex flex-col gap-2">
          <RadioGroup
            legend="대상"
            name="bulk-job-scope"
            value={scope ?? ""}
            options={[
              {
                value: "ITEMS",
                label: `직접 고른 ${count(selected.length)}`,
                isDisabled: !canSendSelected,
              },
              { value: "FILTER", label: "지금 조건에 맞는 전체", isDisabled: filter === null },
            ]}
            onValueChange={(value) => setScope(value as Scope)}
          />
          {scope === "ITEMS" ? (
            <BulkTargetNames names={selected.map((item) => item.name)} unit={unit} />
          ) : filter === null ? null : (
            <p className="break-words text-caption">
              {scope === null ? "전체를 고르면 " : ""}
              {filter.conditions.length > 0
                ? `조건: ${filter.conditions.join(", ")}`
                : "조건을 고르지 않아 사무소 전체가 대상입니다."}
              {kind === "PROPERTY_ACTIVATE" ? " 이 가운데 임시저장 매물만 등록합니다." : ""}
            </p>
          )}
          {filter === null ? (
            <p className="text-caption">
              상세 조건으로 찾은 결과는 전체를 한 번에 바꿀 수 없습니다. 바꿀 항목을 직접 골라
              주세요.
            </p>
          ) : null}
          {selected.length > BULK_JOB_MAX_ITEMS ? (
            <FormAlert>
              직접 고른 항목은 한 번에 {count(BULK_JOB_MAX_ITEMS)}까지 처리할 수 있습니다. 창을 닫고
              {filter === null
                ? "선택을 줄여 주세요."
                : "선택을 줄이거나, 조건을 확인하고 전체를 직접 골라 주세요."}
            </FormAlert>
          ) : null}
          {pickedCount > selected.length ? (
            <FormNotice>
              목록에서 고른 {count(pickedCount)} 가운데 임시저장 매물은 {count(selected.length)}
              입니다.
            </FormNotice>
          ) : null}
          {scope === "FILTER" && pickedCount > 0 ? (
            <FormNotice>직접 고른 항목만이 아니라 조건에 맞는 전체를 처리합니다.</FormNotice>
          ) : null}
        </div>
        {kind === "PROPERTY_CATEGORY" ? (
          <>
            <SelectField
              label="바꿀 카테고리"
              value={category}
              options={[
                { value: "", label: "선택해 주세요" },
                ...categories.map((item) => ({
                  value: String(item.categoryId),
                  label: item.name,
                })),
              ]}
              onValueChange={setCategory}
            />
            {onRetryCategories ? (
              <FormAlert>
                카테고리 목록을 불러오지 못했습니다.
                <Button variant="outlined" size="sm" onClick={onRetryCategories}>
                  다시 불러오기
                </Button>
              </FormAlert>
            ) : null}
            <p className="text-caption">
              이전 카테고리에서 입력한 전용 정보는 지우지 않고 매물 상세에 보관합니다.
            </p>
          </>
        ) : (
          <>
            <MemberSelectField
              label={isAssign ? "새 담당자" : "담당자가 비어 있는 매물의 담당자"}
              value={manager}
              options={[
                {
                  value: "",
                  label: isAssign ? "선택해 주세요" : "나 (담당할 수 없으면 대표)",
                },
                ...(members.data ?? []).map((member) => ({
                  value: String(member.membershipId),
                  label: member.displayName,
                })),
              ]}
              onValueChange={setManager}
            />
            {members.isError ? (
              <FormAlert>
                담당자 목록을 불러오지 못했습니다.
                <Button variant="outlined" size="sm" onClick={() => void members.refetch()}>
                  다시 불러오기
                </Button>
              </FormAlert>
            ) : null}
            {kind === "PROPERTY_ACTIVATE" ? (
              <p className="text-caption">이미 있는 담당자는 바꾸지 않습니다.</p>
            ) : null}
            {kind === "PROPERTY_ASSIGN" ? (
              <Checkbox
                label="담당자가 비어 있는 매물만 채우기"
                checked={onlyUnassigned}
                onCheckedChange={setOnlyUnassigned}
              />
            ) : null}
          </>
        )}
        {scope === null ? (
          <p className="text-caption">대상을 고르면 건수를 확인합니다.</p>
        ) : request === null ? (
          <p className="text-caption">바꿀 값을 고르면 대상 건수를 확인합니다.</p>
        ) : preview.isError ? (
          <div className="flex flex-col items-start gap-3">
            <FormAlert>
              {describeBulkJobPreviewError(
                preview.error,
                "대상 건수를 확인하지 못했습니다. 다시 확인해 주세요.",
              )}
            </FormAlert>
            <Button variant="outlined" size="sm" onClick={() => void preview.refetch()}>
              건수 다시 확인
            </Button>
          </div>
        ) : preview.isFetching || !preview.data ? (
          <p role="status">대상 건수를 확인하고 있습니다.</p>
        ) : total === 0 ? (
          <FormNotice>바꿀 대상이 없습니다. 조건이나 선택을 바꿔 주세요.</FormNotice>
        ) : (
          <div className="flex flex-col gap-2 rounded-control bg-surface px-4 py-3">
            <p role="status" className="font-semibold text-ink">
              대상 {count(total)}
              {ready !== undefined && ready !== total ? ` 중 처리할 수 있는 ${count(ready)}` : ""}
            </p>
            {blocked.map((item) => (
              <p key={item.reason} className="text-caption">
                {count(item.count)}: {describeBulkItemReason(item.reason, kind)}
              </p>
            ))}
            <p className="text-caption">
              시작할 때의 목록으로 처리하며, 그 뒤 다른 사용자가 수정한 항목은 덮어쓰지 않습니다.
            </p>
          </div>
        )}
        {create.isError ? (
          <FormAlert>
            {describeBulkJobError(
              create.error,
              "작업을 시작하지 못했습니다. 잠시 뒤 다시 시도해 주세요.",
            )}
            {isUnresolved && !isWriteOutcomeUnknown(create.error)
              ? " 앞서 보낸 요청으로 작업이 만들어졌을 수 있으니 창을 닫고 ‘최근 일괄 작업’을 먼저 확인해 주세요."
              : ""}
          </FormAlert>
        ) : null}
      </div>
    </Modal>
  );
}
