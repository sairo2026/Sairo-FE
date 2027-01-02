"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { MembershipStatusResponseSchema } from "@/lib/api/contracts/office.schema";
import { apiFetch, createRequestId } from "@/shared/api/client";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/select-field";
import { isApiStatus } from "@/shared/lib/api-messages";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import {
  BULK_LIST_BLOCKED,
  bulkJobUnit,
  describeBulkItemReason,
  describeBulkJobError,
} from "./bulk-job-copy";
import {
  BULK_JOB_MAX_ITEMS,
  createBulkJob,
  fetchBulkTargetState,
  isBulkJobKind,
  listBulkCategories,
} from "./bulk-jobs.api";
import type { BulkJob, BulkJobItem, BulkJobRequest, BulkTargetState } from "./bulk-jobs.api";
import { bulkJobKeys, readOnlyUnassigned, rememberBulkJobRequest } from "./use-bulk-jobs";

type Reading = { kind: "read"; state: BulkTargetState } | { kind: "gone" } | { kind: "error" };

/** 지금 내용을 한꺼번에 읽는 항목 수 */
const READ_CHUNK = 5;
const STAGE_LABEL: Record<string, string> = { DRAFT: "임시저장", ACTIVE: "활성" };

/** 새 작업으로 보내도 바뀌지 않는 이유. 보낼 수 있으면 null이다. keepsManager면 담당자가 있는 매물은 보내지 않는다. */
function describeUnsendable(
  job: BulkJob,
  state: BulkTargetState,
  keepsManager: boolean,
): string | null {
  const isCustomer = job.kind === "CUSTOMER_ASSIGN";
  if (state.isMerged) return describeBulkItemReason("INVALID_TRANSITION");
  if (state.isArchived) {
    return describeBulkItemReason(isCustomer ? "CUSTOMER_ARCHIVED" : "PROPERTY_ARCHIVED");
  }
  if (job.kind === "PROPERTY_ACTIVATE") {
    if (state.registrationStage === "ACTIVE") return describeBulkItemReason("ALREADY_ACTIVE");
    return state.address?.trim() ? null : describeBulkItemReason("ADDRESS_REQUIRED");
  }
  if (job.kind === "PROPERTY_CATEGORY") {
    return state.categoryId === job.categoryId
      ? describeBulkItemReason("ALREADY_IN_CATEGORY")
      : null;
  }
  if (state.managingMembershipId === job.managingMembershipId) return "이미 이 담당자입니다.";
  return keepsManager && state.managingMembershipId
    ? "이미 다른 담당자가 있어 바꾸지 않습니다."
    : null;
}

/**
 * 작업을 시작한 뒤 수정돼 처리하지 않은 항목. 다시 시도로는 바뀌지 않으므로 지금 내용을 읽어 보여 주고,
 * 사용자가 확인해 고른 항목만 그때 읽은 버전으로 새 작업을 만든다.
 */
export function BulkJobConflicts({
  job,
  items,
  isBlocked,
  renderName,
  onResent,
}: {
  job: BulkJob;
  items: readonly BulkJobItem[];
  isBlocked: boolean;
  renderName: (item: BulkJobItem) => ReactNode;
  onResent: (jobId: number) => void;
}) {
  const client = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const members = useAssignableMembers();
  const isAssign = job.kind === "PROPERTY_ASSIGN" || job.kind === "CUSTOMER_ASSIGN";
  const isCategory = job.kind === "PROPERTY_CATEGORY";
  // 처음에 빈 담당자만 채우기로 했으면 그대로 잇는다. 알 수 없으면 다른 사람이 정한 담당자를 덮어쓰지 않는 쪽을 쓴다.
  const onlyUnassigned = readOnlyUnassigned(client, job);
  const keepsManager = onlyUnassigned !== false;
  const categories = useQuery({
    queryKey: bulkJobKeys.categories,
    queryFn: ({ signal }) => listBulkCategories(signal),
    enabled: isCategory,
  });
  // 담당자를 고르지 않은 활성 등록은 처음 만든 사람이 빈 담당자를 맡는다. 이어 보내는 사람이 같은지 확인한다.
  const isCreatorDefault = job.kind === "PROPERTY_ACTIVATE" && !job.managingMembershipId;
  const me = useQuery({
    queryKey: ["home", "my-membership"],
    queryFn: () => apiFetch("/api/memberships/me", { schema: MembershipStatusResponseSchema }),
    enabled: isCreatorDefault,
  });
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  const isSameSession = () => readTabPrincipalEpoch("member") === epoch;
  const [readings, setReadings] = useState<ReadonlyMap<number, Reading>>(new Map());
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [isReading, setIsReading] = useState(false);
  const [isUnresolved, setIsUnresolved] = useState(false);
  const reader = useRef<AbortController | null>(null);
  const sending = useRef(false);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  useEffect(() => () => reader.current?.abort(), []);

  const create = useMutation({
    mutationFn: ({ body, key }: { body: BulkJobRequest; key: string }) => createBulkJob(body, key),
    onSuccess: (next, { body }) => {
      if (!isSameSession()) return;
      client.setQueryData(bulkJobKeys.detail(next.jobId), next);
      rememberBulkJobRequest(client, next.jobId, body);
      void client.invalidateQueries({ queryKey: bulkJobKeys.list });
      onResent(next.jobId);
    },
    onError: (error) => {
      if (!isSameSession() || !isWriteOutcomeUnknown(error)) return;
      setIsUnresolved(true);
      void client.invalidateQueries({ queryKey: bulkJobKeys.list });
    },
    onSettled: () => {
      sending.current = false;
    },
  });

  const waiting = items.filter((item) => {
    const kind = readings.get(item.targetId)?.kind;
    return kind === undefined || kind === "error";
  });

  async function review() {
    if (reader.current || !isSameSession()) return;
    const controller = new AbortController();
    const { signal } = controller;
    reader.current = controller;
    setIsReading(true);
    for (let start = 0; start < waiting.length; start += READ_CHUNK) {
      let isDenied = false;
      const found = await Promise.all(
        waiting.slice(start, start + READ_CHUNK).map(async (item): Promise<[number, Reading]> => {
          try {
            const state = await fetchBulkTargetState(item.targetType, item.targetId, signal);
            return [item.targetId, { kind: "read", state }];
          } catch (error) {
            if (isApiStatus(error, 404)) return [item.targetId, { kind: "gone" }];
            if (isApiStatus(error, 403) || isApiStatus(error, 429)) isDenied = true;
            return [item.targetId, { kind: "error" }];
          }
        }),
      );
      if (signal.aborted || !isSameSession()) return;
      setReadings((current) => new Map([...current, ...found]));
      // 조회가 거부됐으면 남은 항목을 이어서 묻지 않는다.
      if (isDenied) break;
    }
    reader.current = null;
    setIsReading(false);
  }

  const sendable = items.flatMap((item) => {
    const reading = readings.get(item.targetId);
    return reading?.kind === "read" && describeUnsendable(job, reading.state, keepsManager) === null
      ? [{ id: item.targetId, version: reading.state.version }]
      : [];
  });
  const chosen = sendable.filter((item) => picked.has(item.id));
  // 만든 사람의 번호를 직접 보내면 파일에 적힌 담당자를 찾지 못한 매물까지 그 사람에게 넘어간다. 그래서 만든 사람이 이어
  // 보낼 때는 번호 없이 보내고, 다른 사람이면 담당자가 비어 있는 매물을 보내지 않는다.
  const lacksManager = chosen.some(({ id }) => {
    const reading = readings.get(id);
    return reading?.kind === "read" && !reading.state.managingMembershipId;
  });
  const needsChoice =
    isCreatorDefault &&
    me.isSuccess &&
    me.data.membershipId !== job.createdByMembershipId &&
    lacksManager;
  const managerId = job.managingMembershipId;
  const manager = members.data?.find(
    (item) => item.membershipId === (isCreatorDefault ? job.createdByMembershipId : managerId),
  );
  const category = categories.data?.items.find((item) => item.categoryId === job.categoryId);
  // 무엇으로 바뀌는지 보여 줄 수 있을 때만 보낸다.
  const goal = isAssign
    ? manager &&
      `새 담당자: ${manager.displayName}${keepsManager ? " (담당자가 비어 있는 매물만)" : ""}`
    : isCategory
      ? category && `바꿀 카테고리: ${category.name}`
      : members.isSuccess && (manager || !managerId) && (!isCreatorDefault || me.isSuccess)
        ? `활성으로 등록합니다. 이미 있는 담당자는 바꾸지 않습니다. 비어 있는 담당자: ${manager?.displayName ?? "대표"}`
        : undefined;
  const goalQuery = isCategory
    ? categories
    : isCreatorDefault && !me.isSuccess && !members.isError
      ? me
      : members;
  const unit = bulkJobUnit(job.kind);
  const count = (value: number) => `${value.toLocaleString("ko-KR")}${unit}`;
  const isTooMany = chosen.length > BULK_JOB_MAX_ITEMS;
  const canSend =
    !isReadOnly &&
    !isBlocked &&
    Boolean(goal) &&
    !needsChoice &&
    chosen.length > 0 &&
    !isTooMany &&
    !isReading;

  function send() {
    if (!canSend || sending.current || !isSameSession() || !isBulkJobKind(job.kind)) return;
    sending.current = true;
    const body: BulkJobRequest = {
      kind: job.kind,
      selection: { type: "ITEMS", items: chosen },
      ...(managerId ? { managingMembershipId: managerId } : {}),
      ...(isCategory && job.categoryId ? { categoryId: job.categoryId } : {}),
      ...(job.kind === "PROPERTY_ASSIGN" && keepsManager ? { onlyUnassigned: true } : {}),
    };
    const text = JSON.stringify(body);
    // 같은 내용을 다시 보내면 같은 키를 써서 작업이 두 번 만들어지지 않게 한다.
    if (attempt.current?.body !== text) attempt.current = { body: text, key: createRequestId() };
    create.mutate({ body, key: attempt.current.key });
  }

  function describeState(state: BulkTargetState): string {
    const name =
      state.managingMemberName ??
      members.data?.find((item) => item.membershipId === state.managingMembershipId)?.displayName;
    const parts = [state.managingMembershipId ? `담당 ${name ?? "이름 확인 못 함"}` : "담당 없음"];
    if (job.kind !== "CUSTOMER_ASSIGN") {
      parts.unshift(STAGE_LABEL[state.registrationStage ?? ""] ?? "등록 단계 확인 필요");
      parts.push(state.categoryName ?? "카테고리 없음", state.address?.trim() || "주소 없음");
    }
    return `지금 내용: ${parts.join(" · ")}`;
  }

  return (
    <section className="flex flex-col gap-3">
      <p className="text-caption">
        아래 항목은 확인한 뒤 내용이 수정돼 바꾸지 않았습니다. 다시 시도로는 처리되지 않으니 지금
        내용을 확인하고, 그래도 바꿀 항목을 골라 새 작업으로 처리해 주세요.
      </p>
      {onlyUnassigned === null ? (
        <p className="text-caption">
          처음에 담당자가 비어 있는 매물만 골랐는지 확인할 수 없어, 담당자가 없는 매물만 이어서
          처리합니다. 이미 담당자가 있는 매물은 목록에서 다시 골라 주세요.
        </p>
      ) : null}
      <ul className="flex flex-col gap-3" aria-label="수정돼 처리하지 않은 항목">
        {items.map((item) => {
          const reading = readings.get(item.targetId);
          const refusal =
            reading?.kind === "read"
              ? describeUnsendable(job, reading.state, keepsManager)
              : undefined;
          return (
            <li key={item.itemNo} className="flex flex-col gap-1 break-words">
              {renderName(item)}
              {reading?.kind === "read" ? (
                <span className="text-caption">{describeState(reading.state)}</span>
              ) : null}
              {reading?.kind === "gone" ? (
                <span className="text-caption">{describeBulkItemReason("RESOURCE_NOT_FOUND")}</span>
              ) : null}
              {reading?.kind === "error" ? (
                <span className="text-caption text-danger">지금 내용을 불러오지 못했습니다.</span>
              ) : null}
              {refusal ? <span className="text-caption">{refusal}</span> : null}
              {refusal === null && !isReadOnly ? (
                <Checkbox
                  label="확인했고 새 작업으로 바꿉니다"
                  ariaLabel={`${item.name ?? "항목"} 확인했고 새 작업으로 바꿉니다`}
                  checked={picked.has(item.targetId)}
                  disabled={create.isPending}
                  onCheckedChange={(checked) =>
                    setPicked((current) => {
                      const next = new Set(current);
                      if (checked) next.add(item.targetId);
                      else next.delete(item.targetId);
                      return next;
                    })
                  }
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      {waiting.length > 0 ? (
        <div>
          <Button variant="outlined" size="sm" isLoading={isReading} onClick={() => void review()}>
            지금 내용 확인
          </Button>
        </div>
      ) : null}
      {sendable.length > 0 && !isReadOnly ? (
        <div className="flex flex-col items-start gap-3">
          {needsChoice ? (
            <FormAlert>
              담당자가 비어 있는 매물은 이 작업을 만든 사람만 이어서 처리할 수 있습니다. 매물
              목록에서 담당자를 골라 활성 등록해 주세요.
            </FormAlert>
          ) : goal ? (
            <p className="font-semibold text-ink">{goal}</p>
          ) : null}
          {!goal && goalQuery.isSuccess ? (
            <FormAlert>
              이 작업에서 고른 {isCategory ? "카테고리" : "담당자"}를 지금은 쓸 수 없습니다.
              목록에서 새로 골라 처리해 주세요.
            </FormAlert>
          ) : null}
          {!goal && goalQuery.isError ? (
            <FormAlert>
              무엇으로 바꿀지 확인하지 못했습니다.
              <Button variant="outlined" size="sm" onClick={() => void goalQuery.refetch()}>
                다시 불러오기
              </Button>
            </FormAlert>
          ) : null}
          {isBlocked ? <FormAlert>{BULK_LIST_BLOCKED}</FormAlert> : null}
          {isTooMany ? (
            <FormAlert>한 번에 {count(BULK_JOB_MAX_ITEMS)}까지 고를 수 있습니다.</FormAlert>
          ) : null}
          <Button size="sm" isLoading={create.isPending} disabled={!canSend} onClick={send}>
            고른 {count(chosen.length)} 새 작업으로 처리
          </Button>
          {create.isError ? (
            <FormAlert>
              {describeBulkJobError(
                create.error,
                "새 작업을 시작하지 못했습니다. 잠시 뒤 다시 시도해 주세요.",
              )}
              {isUnresolved && !isWriteOutcomeUnknown(create.error)
                ? " 앞서 보낸 요청으로 작업이 만들어졌을 수 있으니 ‘최근 일괄 작업’을 먼저 확인해 주세요."
                : ""}
            </FormAlert>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
