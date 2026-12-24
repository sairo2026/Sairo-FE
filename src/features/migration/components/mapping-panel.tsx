"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { StatusBadge } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { TextField } from "@/shared/components/ui/text-field";
import { ApiError } from "@/shared/api/api-error";
import {
  confirmImportMapping,
  fetchImportBatch,
  fetchVersionedMappingSuggestion,
} from "../api/migration.api";
import type { ExcludeReasonCode, MappingConfirmWire, MappingSuggestionWire } from "../api/wire";
import { adoptNewerBatch, migrationKeys, useMappingSuggestion } from "../hooks/migration-queries";
import { IMPORT_COPY, describeMigrationError } from "../model/messages";
import {
  DEFAULT_EXCLUDE_REASON,
  EXCLUDE,
  EXCLUDE_REASON_LABEL,
  EXTRA_INFO,
  ROW_STATUS_LABEL,
  UNMAPPED,
  buildMappingBody,
  excludeReasonOptions,
  initialState,
  isSensitiveColumn,
  rowHint,
  rowStatus,
  selectableFields,
  supportsExtraInfo,
  validateMapping,
} from "../model/mapping-model";
import type { MappingProblems, MappingState, RowStatus } from "../model/mapping-model";

type Props = {
  batchId: number;
  version: number;
  isLocked: boolean;
};

/** 같은 배치에 같은 원본 시스템·열 연결을 저장하는지 비교하는 값이다. 열 순서와 상관없이 같으면 같다. */
/**
 * 서버가 대상 항목(targetField)을 허용하지 않아 400을 줄 때, 보존으로 보낸 열이 있으면 민감한 열 때문일 수 있다.
 * 어느 열을 어떻게 바꿔야 하는지 알려 준다(서버가 준 문장은 읽지 않는다).
 */
function sensitiveSaveMessage(
  caught: unknown,
  request: { body: MappingConfirmWire },
  data: MappingSuggestionWire | undefined,
): string | null {
  if (!(caught instanceof ApiError) || caught.status !== 400) return null;
  const refused = (caught.fieldErrors ?? []).some(
    (item) => item.field.endsWith("targetField") && item.code === "NOT_ALLOWED",
  );
  if (!refused) return null;
  const preserved = request.body.mappings.filter((item) => item.targetField === EXTRA_INFO);
  if (preserved.length === 0) return null;
  const known = data ? preserved.filter((item) => isSensitiveColumn(data, item.sourceColumn)) : [];
  const names = (known.length > 0 ? known : preserved).map((item) => item.sourceColumn);
  return IMPORT_COPY.sensitiveSaveRefused(names.join(", "), known.length > 0);
}

function mappingKey(request: { batchId: number; body: MappingConfirmWire }): string {
  const mappings = request.body.mappings
    .map((item) => `${item.sourceColumn}\u0000${item.targetField}`)
    .sort();
  return JSON.stringify([request.batchId, request.body.sourceSystem, mappings]);
}

const STATUS_TONE: Record<RowStatus, "teal" | "amber" | "gray"> = {
  AUTO: "teal",
  CONFIRM: "amber",
  LINKED: "teal",
  MEMO: "teal",
  EXTRA: "teal",
  EXCLUDED: "gray",
  REVIEW: "amber",
};

function MappingForm({
  batchId,
  version,
  isLocked,
  initial,
}: Props & { initial: Awaited<ReturnType<typeof fetchVersionedMappingSuggestion>> }) {
  const queryClient = useQueryClient();
  const [data, setData] = useState(initial.suggestion);
  const [draftVersion, setDraftVersion] = useState(initial.batch.version);
  const [state, setState] = useState<MappingState>(() => initialState(initial.suggestion));
  const [sourceSystem, setSourceSystem] = useState("");
  const [errors, setErrors] = useState<MappingProblems>({});
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  // 매핑 저장은 서버가 CSV를 다시 읽고 매핑 버전을 새로 만드는 무거운 요청이다. 입력 방식(더블 클릭,
  // Enter 자동 반복, 터치)이나 간격과 상관없이 같은 저장이 두 번 나가지 않도록 시간이 아니라 상태로 막는다.
  // 요청 중에는 다시 보내지 않고, 저장에 성공한 같은 내용은 서버 버전이 그대로인 동안 다시 보내지 않는다.
  // 실패하면 기억하지 않으므로 사용자가 다시 시도할 수 있다.
  const inFlight = useRef(false);
  const lastSaved = useRef<{ key: string; version: number } | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isReloading, setIsReloading] = useState(false);
  const isStale = draftVersion < version;

  const mutation = useMutation({
    mutationFn: confirmImportMapping,
    onSuccess: async (saved, request) => {
      lastSaved.current = { key: mappingKey(request), version: saved.version };
      setDraftVersion(saved.version);
      setError(undefined);
      setMessage(IMPORT_COPY.mappingSaved);
      await queryClient.invalidateQueries({ queryKey: migrationKeys.batch(batchId) });
    },
    onError: async (caught, request) => {
      setMessage(undefined);
      setError(
        sensitiveSaveMessage(caught, request, data) ??
          describeMigrationError(caught, "매핑을 저장하지 못했습니다."),
      );
      // 다른 탭·사용자가 먼저 바꿨으면 지금 서버의 상세와 미리보기를 다시 받아 그 내용으로 다시 확인받는다.
      if (caught instanceof ApiError && caught.code === "VERSION_CONFLICT") {
        await queryClient.invalidateQueries({ queryKey: migrationKeys.batch(batchId) });
      }
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  async function reloadMapping() {
    if (inFlight.current) return;
    inFlight.current = true;
    setIsReloading(true);
    setError(undefined);
    setMessage(undefined);
    try {
      const latest = await fetchVersionedMappingSuggestion(batchId);
      queryClient.setQueryData(migrationKeys.suggestion(batchId), latest);
      adoptNewerBatch(queryClient, latest.batch);
      setData(latest.suggestion);
      setDraftVersion(latest.batch.version);
      setState(initialState(latest.suggestion));
      setSourceSystem("");
      setErrors({});
      lastSaved.current = null;
    } catch (caught) {
      setError(describeMigrationError(caught, "최신 매핑을 불러오지 못했습니다."));
    } finally {
      setIsReloading(false);
      inFlight.current = false;
    }
  }

  async function submit() {
    if (isLocked || draftVersion !== version || inFlight.current) return;
    const problems = validateMapping(data, state, sourceSystem, IMPORT_COPY);
    setErrors(problems);
    setError(undefined);
    setMessage(undefined);
    if (problems.sourceSystem || problems.mapping || problems.excluded) return;
    const request = {
      batchId,
      version: draftVersion,
      body: buildMappingBody(state, sourceSystem),
    };
    inFlight.current = true;
    const saved = lastSaved.current;
    if (saved && saved.key === mappingKey(request) && saved.version === draftVersion) {
      // 이 화면이 저장한 내용 그대로다. 다른 탭·사용자가 그 뒤에 바꾸지 않았는지 서버 버전을 확인한다.
      // 그대로면 다시 저장하지 않는다. 바뀌었으면 최신 매핑을 다시 확인받는다.
      setIsChecking(true);
      try {
        const current = await fetchImportBatch(batchId);
        if (current.version === saved.version) {
          setMessage(IMPORT_COPY.mappingSaved);
        } else {
          adoptNewerBatch(queryClient, current);
        }
      } catch (caught) {
        setError(describeMigrationError(caught, "매핑 상태를 확인하지 못했습니다."));
      } finally {
        inFlight.current = false;
        setIsChecking(false);
      }
      return;
    }
    mutation.mutate(request);
  }

  const preserves = supportsExtraInfo(data);
  const fields = selectableFields(data);
  const reasonOptions = excludeReasonOptions(data);

  if (data.availableTargetFields.length === 0) {
    return <FormAlert>{IMPORT_COPY.noTargetFields}</FormAlert>;
  }

  return (
    <div className="flex flex-col gap-5">
      <TextField
        label={IMPORT_COPY.sourceSystemLabel}
        value={sourceSystem}
        onValueChange={(value) => {
          setSourceSystem(value);
          setErrors((current) => ({ ...current, sourceSystem: undefined }));
        }}
        error={errors.sourceSystem}
        hint={IMPORT_COPY.sourceSystemHint}
        maxLength={50}
        disabled={isLocked || isReloading}
        required
      />
      <p className="text-caption text-ink-2">{IMPORT_COPY.scoreMeaning}</p>
      <p className="text-caption text-ink-2">
        {preserves ? IMPORT_COPY.preserveDefaultHint : IMPORT_COPY.legacyUnmappedHint}
      </p>
      <div className="overflow-x-auto rounded-control border border-line">
        <table className="w-full min-w-[40rem] border-collapse text-left text-caption">
          <caption className="sr-only">원본 열과 사이로 항목 연결</caption>
          <thead className="bg-surface">
            <tr>
              {["원본 열", "샘플 값", "사이로 항목", "상태"].map((column) => (
                <th key={column} scope="col" className="px-3 py-2 font-semibold text-ink">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.sourceColumns.map((column) => {
              const value = state.selection[column.name] ?? UNMAPPED;
              const status = rowStatus(data, column.name, value);
              // 서버가 민감하다고 판정한 열(없으면 제목으로 보조 판단)은 제외(구버전 서버는 연결 안 함)만 고를 수 있다.
              const sensitive = isSensitiveColumn(data, column.name);
              const hint = rowHint(column.name, value, sensitive);
              return (
                <tr key={column.name} className="border-t border-line align-top">
                  <th scope="row" className="px-3 py-2 text-left font-semibold text-ink">
                    {column.name}
                  </th>
                  <td className="px-3 py-2 text-ink-2">{column.sampleValues.join(", ") || "-"}</td>
                  <td className="px-3 py-2">
                    <select
                      aria-label={`${column.name} 열에 연결할 사이로 항목`}
                      value={value}
                      disabled={isLocked || isReloading}
                      onChange={(event) => {
                        const next = event.target.value;
                        setState((current) => ({
                          ...current,
                          selection: { ...current.selection, [column.name]: next },
                        }));
                        setErrors((current) => ({
                          ...current,
                          mapping: undefined,
                          excluded: undefined,
                        }));
                      }}
                      className="h-10 w-full rounded-control border border-line bg-surface px-2 text-caption"
                    >
                      {preserves ? null : <option value={UNMAPPED}>연결 안 함</option>}
                      {preserves ? (
                        <option value={EXTRA_INFO} disabled={sensitive}>
                          추가 정보로 보존
                        </option>
                      ) : null}
                      {fields.map((field) => (
                        <option key={field.field} value={field.field} disabled={sensitive}>
                          {field.label}
                          {field.required ? " (필수)" : ""}
                        </option>
                      ))}
                      {preserves ? <option value={EXCLUDE}>제외(이전하지 않음)</option> : null}
                    </select>
                    {value === UNMAPPED ? (
                      <span className="mt-1 block text-ink-2">
                        {IMPORT_COPY.unmappedNotMigrated}
                      </span>
                    ) : null}
                    {value === EXTRA_INFO ? (
                      <span className="mt-1 block text-ink-2">
                        원본 열 이름과 함께 메모에 남습니다.
                      </span>
                    ) : null}
                    {value === EXCLUDE ? (
                      <label className="mt-1 flex flex-col gap-1 text-ink-2">
                        <span>{IMPORT_COPY.excludeReasonLabel(column.name)}</span>
                        <select
                          aria-label={IMPORT_COPY.excludeReasonLabel(column.name)}
                          value={state.excludeReasons[column.name] ?? DEFAULT_EXCLUDE_REASON}
                          disabled={isLocked || isReloading}
                          onChange={(event) => {
                            const reason = event.target.value as ExcludeReasonCode;
                            setState((current) => ({
                              ...current,
                              excludeReasons: { ...current.excludeReasons, [column.name]: reason },
                            }));
                          }}
                          className="h-10 w-full rounded-control border border-line bg-surface px-2 text-caption"
                        >
                          {reasonOptions.map((code) => (
                            <option key={code} value={code}>
                              {EXCLUDE_REASON_LABEL[code]}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                    {hint ? <span className="mt-1 block text-ink-2">{hint}</span> : null}
                  </td>
                  <td className="px-3 py-2 text-ink-2">
                    <StatusBadge tone={STATUS_TONE[status]} label={ROW_STATUS_LABEL[status]} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {errors.mapping ? <FormAlert>{errors.mapping}</FormAlert> : null}
      {errors.excluded ? <FormAlert>{errors.excluded}</FormAlert> : null}
      {error || isStale ? (
        <FormAlert>
          {error ?? "다른 곳에서 먼저 바뀌었습니다. 최신 매핑을 불러와 열 연결을 확인해 주세요."}
        </FormAlert>
      ) : null}
      {message && !isStale ? (
        <p role="status" className="text-caption font-semibold text-primary">
          {message}
        </p>
      ) : null}
      <div>
        {isStale ? (
          <Button
            key="reload"
            isLoading={isReloading}
            disabled={isLocked || mutation.isPending || isChecking}
            guardDoubleClick
            onClick={reloadMapping}
          >
            최신 매핑 불러오기
          </Button>
        ) : (
          <Button
            key="save"
            isLoading={mutation.isPending || isChecking || isReloading}
            disabled={isLocked || draftVersion !== version}
            guardDoubleClick
            onClick={submit}
          >
            매핑 확정하고 미리보기
          </Button>
        )}
      </div>
    </div>
  );
}

export function MappingPanel({ batchId, version, isLocked }: Props) {
  const query = useMappingSuggestion(batchId, true);
  return (
    <Card title="매핑 검토">
      <p className="mb-4 text-caption text-ink-2">
        올린 파일의 열이 사이로의 어떤 항목인지 확인합니다. 추천은 참고용이며 바꿀 수 있습니다.{" "}
        {IMPORT_COPY.mappingRequiredHint}
      </p>
      <QueryGate query={query} loadingLabel="매핑 제안을 불러오는 중입니다.">
        {(initial) => (
          <MappingForm batchId={batchId} version={version} isLocked={isLocked} initial={initial} />
        )}
      </QueryGate>
    </Card>
  );
}
