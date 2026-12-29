"use client";

import { useMutation, useQueryClient, useIsMutating } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { propertyKeys } from "@/features/property/hooks/property-queries";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { TextLink } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import {
  activationKey,
  activateProperties,
  type ActivationInput,
  type ActivationResult,
  type ActivationPage,
} from "../api/property-activation.api";
import type { ImportBatchDetail } from "../api/wire";
import { useActivationPage } from "./import-execution-options";

const statusText: Record<string, string> = {
  READY: "활성 등록 가능",
  ACTIVATED: "활성 등록 완료",
  ALREADY_ACTIVE: "이미 활성 등록됨",
  ADDRESS_REQUIRED: "주소 필요",
  MANAGER_UNAVAILABLE: "담당자 확인 필요",
  MANAGER_ALREADY_SET: "기존 담당자 유지",
  ADDRESS_ALREADY_SET: "기존 주소 유지",
  VERSION_CONFLICT: "다른 사용자가 수정했습니다. 최신 내용을 확인해 주세요.",
  RESOURCE_NOT_FOUND: "매물을 찾을 수 없습니다.",
  PROPERTY_ARCHIVED: "보관된 매물입니다.",
  INCOMPLETE_FOR_ACTIVATION: "주소와 담당자를 확인해 주세요.",
  INVALID_REQUEST: "입력 내용을 확인해 주세요.",
  DUPLICATE_PROPERTY: "중복 후보를 매물 상세에서 확인해 주세요.",
};

export function PropertyActivationPanel({
  batch,
  isLocked,
}: {
  batch: ImportBatchDetail;
  isLocked: boolean;
}) {
  const { role, context, isReadOnly } = useOfficeAccess();
  if (
    role !== "OWNER" ||
    context.officeId !== batch.officeId ||
    batch.targetType !== "PROPERTY" ||
    !["COMPLETED", "FAILED"].includes(batch.status)
  )
    return null;
  return (
    <Activation
      key={`${batch.officeId}:${batch.batchId}:${batch.version}`}
      batchId={batch.batchId}
      officeId={batch.officeId}
      locked={isLocked || isReadOnly}
    />
  );
}

type Review = { page: ActivationPage; items: ActivationInput[]; result: ActivationResult };
type Selection = Record<number, { version: number; address: string }>;
function Activation({
  batchId,
  officeId,
  locked,
}: {
  batchId: number;
  officeId: number;
  locked: boolean;
}) {
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(25);
  const client = useQueryClient();
  const query = useActivationPage(batchId, true, page, size);
  const data = query.data;
  const key = activationKey(officeId, batchId);
  const [selected, setSelected] = useState<Selection>({});
  const [manager, setManager] = useState<number>();
  const [review, setReview] = useState<Review>();
  const [report, setReport] = useState<ActivationResult>();
  const [message, setMessage] = useState<string>();
  const writing = useRef(false);
  const pending = useIsMutating({ mutationKey: key }) > 0;
  const change = useMutation({
    mutationKey: key,
    retry: false,
    mutationFn: ({
      items,
      confirm,
    }: {
      items: ActivationInput[];
      confirm: boolean;
      page: ActivationPage;
    }) => activateProperties(batchId, items, confirm),
    onSuccess: (result, request) => {
      if (!request.confirm) {
        setReview({ page: request.page, items: request.items, result });
        return;
      }
      setReport(result);
      const success = result.items.filter((i) =>
        ["ACTIVATED", "ALREADY_ACTIVE"].includes(i.status),
      );
      setSelected((current) => {
        const next = { ...current };
        for (const item of success) delete next[item.propertyId];
        return next;
      });
    },
    onError: (_, request) => {
      setMessage(
        request.confirm
          ? "등록 결과가 확인되지 않았습니다. 다시 보내기 전에 최신 매물 상태를 확인해 주세요."
          : "미리보기를 확인하지 못했습니다. 입력과 권한을 확인하고 다시 시도해 주세요.",
      );
    },
    onSettled: async (_result, _error, request) => {
      try {
        if (request.confirm) {
          setReview(undefined);
          // 서버는 한 건씩 처리하므로 실패 응답에도 일부가 이미 저장됐을 수 있다.
          await Promise.all([
            client.invalidateQueries({ queryKey: key }),
            client.invalidateQueries({ queryKey: propertyKeys.all }),
          ]);
        }
      } finally {
        writing.current = false;
      }
    },
  });

  if (query.isPending) return <p role="status">매물 상태를 확인하고 있습니다.</p>;
  if (query.isError)
    return (
      <FormAlert>
        매물 상태를 확인하지 못했습니다. 권한과 연결을 확인해 주세요.
        <Button variant="outlined" onClick={() => void query.refetch()}>
          매물 상태 다시 확인
        </Button>
      </FormAlert>
    );
  if (!data)
    return <FormNotice>매물 목록에서 이전된 매물의 주소와 담당자를 확인해 주세요.</FormNotice>;

  const disabled = locked || query.isFetching || pending;
  const drafts = data.items.filter((row) => row.registrationStage === "DRAFT");
  const chosen = drafts.filter((row) => selected[row.propertyId]?.version === row.version);
  const managerId = manager ?? data.defaultManagingMembershipId;
  const preview = review?.page === data ? review : undefined;
  const ready =
    preview?.items.filter((input) =>
      preview.result.items.some((i) => i.propertyId === input.propertyId && i.status === "READY"),
    ) ?? [];
  const items: ActivationInput[] = chosen.map((row) => {
    const address = selected[row.propertyId]?.address.trim();
    return {
      propertyId: row.propertyId,
      version: row.version,
      ...(!row.address && address ? { address } : {}),
      ...((row.managingMembershipId === null || row.managingMembershipId === undefined) && managerId
        ? { managingMembershipId: managerId }
        : {}),
    };
  });
  function edit(next: Selection) {
    setReview(undefined);
    setSelected(next);
    setMessage(undefined);
    setReport(undefined);
  }
  function run(confirm: boolean) {
    const targets = confirm ? ready : items;
    if (disabled || writing.current || !targets.length || !data) return;
    writing.current = true;
    setReview(undefined);
    setReport(undefined);
    setMessage(undefined);
    change.mutate({ items: targets, confirm, page: data });
  }
  const navigate = (next: number, nextSize = size) => {
    edit({});
    setPage(next);
    setSize(nextSize);
  };
  const summary = preview?.result ?? report;
  return (
    <Card title="가져온 매물 등록 상태">
      <div className="grid gap-4">
        <p role="status">
          활성 등록 {data.activeCount}건 · 임시저장 {data.draftCount}건
        </p>
        <p className="text-caption text-ink-2">
          주소와 담당자가 모두 확인된 매물만 사무소에서 사용할 수 있습니다. 기존 주소와 담당자는
          유지되며 외부에 공개되지 않습니다.
        </p>
        {message ? <FormAlert>{message}</FormAlert> : null}
        {summary ? (
          <FormNotice>
            {summary.confirmed
              ? `활성 등록 완료 ${summary.items.filter((i) => i.status === "ACTIVATED").length}건 · 이미 활성 ${summary.items.filter((i) => i.status === "ALREADY_ACTIVE").length}건 · 확인 필요 ${summary.items.filter((i) => !["ACTIVATED", "ALREADY_ACTIVE"].includes(i.status)).length}건`
              : `미리보기 · 활성 등록 가능 ${ready.length}건 · 제외 ${summary.items.length - ready.length}건`}
          </FormNotice>
        ) : null}
        {drafts.length && !locked ? (
          <>
            <p className="text-caption text-ink-2">
              현재 페이지에서 최대 100건을 선택하세요. 페이지를 바꾸면 선택과 입력 내용이
              초기화됩니다. 실제 주소를 모르면 빈칸으로 남겨 주세요.
            </p>
            {drafts.some(
              (row) => row.managingMembershipId === null || row.managingMembershipId === undefined,
            ) ? (
              <DraftManager
                owner={data.defaultManagingMembershipId}
                value={managerId}
                disabled={disabled}
                onChange={(id) => {
                  edit(selected);
                  setManager(id);
                }}
              />
            ) : null}
            <Checkbox
              label="이 페이지 임시저장 매물 전체 선택"
              disabled={disabled}
              checked={chosen.length === drafts.length}
              onCheckedChange={(checked) =>
                edit(
                  checked
                    ? Object.fromEntries(
                        drafts.map((row) => [
                          row.propertyId,
                          selected[row.propertyId]?.version === row.version
                            ? (selected[row.propertyId] ?? { version: row.version, address: "" })
                            : { version: row.version, address: "" },
                        ]),
                      )
                    : {},
                )
              }
            />
          </>
        ) : null}
        <ul className="grid gap-3">
          {data.items.map((row) => {
            const id = row.propertyId;
            const input = selected[id]?.version === row.version ? selected[id] : undefined;
            const result = summary?.items.find((i) => i.propertyId === id);
            return (
              <li key={id} className="grid gap-2 rounded-card-flat border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {row.registrationStage === "DRAFT" && !locked ? (
                    <Checkbox
                      label={row.name}
                      checked={!!input}
                      disabled={disabled}
                      onCheckedChange={(checked) => {
                        const next = { ...selected };
                        if (checked) next[id] = { version: row.version, address: "" };
                        else delete next[id];
                        edit(next);
                      }}
                    />
                  ) : (
                    <span>{row.name}</span>
                  )}
                  <TextLink href={`/properties/${id}`}>매물 상세</TextLink>
                </div>
                <span className="text-caption text-ink-2">
                  {row.address || "주소 미입력"} ·{" "}
                  {row.registrationStage === "ACTIVE"
                    ? "활성 등록"
                    : (statusText[row.reason ?? ""] ?? "임시저장")}
                </span>
                {input && !row.address && row.registrationStage === "DRAFT" && !locked ? (
                  <TextField
                    label={row.name + " 주소"}
                    value={input.address}
                    maxLength={200}
                    autoComplete="off"
                    disabled={disabled}
                    onValueChange={(address) => edit({ ...selected, [id]: { ...input, address } })}
                  />
                ) : null}
                {result ? <span className="text-caption">{statusText[result.status]}</span> : null}
              </li>
            );
          })}
        </ul>
        {!locked && drafts.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outlined"
              disabled={disabled || !items.length}
              onClick={() => run(false)}
            >
              선택한 매물 미리보기
            </Button>
            {ready.length ? (
              <Button disabled={disabled} onClick={() => run(true)}>
                확인한 {ready.length}건 활성 등록
              </Button>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <SelectField
            label="페이지당 매물 수"
            disabled={query.isFetching || pending}
            value={String(size)}
            options={[25, 50, 100].map((n) => ({ value: String(n), label: n + "건" }))}
            onValueChange={(next) => navigate(0, Number(next))}
          />
          <Button
            variant="outlined"
            disabled={pending || query.isFetching || page === 0}
            onClick={() => navigate(page - 1)}
          >
            이전 매물
          </Button>
          <span>{page + 1}쪽</span>
          <Button
            variant="outlined"
            disabled={pending || query.isFetching || !data.hasNext}
            onClick={() => navigate(page + 1)}
          >
            다음 매물
          </Button>
          <Button
            variant="outlined"
            disabled={pending || query.isFetching}
            onClick={() => {
              setReview(undefined);
              void query.refetch();
            }}
          >
            매물 상태 다시 확인
          </Button>
        </div>
      </div>
    </Card>
  );
}

function DraftManager({
  owner,
  value,
  disabled,
  onChange,
}: {
  owner?: number | null;
  value?: number | null;
  disabled: boolean;
  onChange: (id: number) => void;
}) {
  const members = useAssignableMembers();
  return (
    <MemberSelectField
      label="담당자가 없는 매물에 지정할 담당자"
      disabled={disabled || !members.isSuccess}
      value={String(value ?? "")}
      placeholder="담당자 선택"
      options={(members.data ?? []).map((m) => ({
        value: String(m.membershipId),
        label: m.displayName + (owner === m.membershipId ? " · 대표 (기본)" : ""),
      }))}
      onValueChange={(id) => {
        if (id) onChange(Number(id));
      }}
    />
  );
}
