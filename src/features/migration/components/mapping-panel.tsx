"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { ImportMappingSuggestionResponse } from "@/lib/api/contracts/migration.schema";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { StatusBadge } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { TextField } from "@/shared/components/ui/text-field";
import { ApiError } from "@/shared/api/api-error";
import { confirmImportMapping, fetchImportBatch } from "../api/migration.api";
import type { ImportMappingConfirmRequest } from "@/lib/api/contracts/migration.schema";
import { migrationKeys, useMappingSuggestion } from "../hooks/migration-queries";
import { IMPORT_COPY, describeMigrationError } from "../model/messages";

const UNMAPPED = "";

type Props = {
  batchId: number;
  version: number;
  isLocked: boolean;
};

/** 같은 배치에 같은 원본 시스템·열 연결을 저장하는지 비교하는 값이다. 열 순서와 상관없이 같으면 같다. */
function mappingKey(request: { batchId: number; body: ImportMappingConfirmRequest }): string {
  const mappings = request.body.mappings
    .map((item) => `${item.sourceColumn}\u0000${item.targetField}`)
    .sort();
  return JSON.stringify([request.batchId, request.body.sourceSystem, mappings]);
}

function initialSelection(data: ImportMappingSuggestionResponse): Record<string, string> {
  const selection: Record<string, string> = {};
  for (const column of data.sourceColumns) {
    selection[column.name] = column.mappedTargetField ?? UNMAPPED;
  }
  return selection;
}

export function validateMapping(
  data: ImportMappingSuggestionResponse,
  selection: Record<string, string>,
  sourceSystem: string,
): { sourceSystem?: string; mapping?: string } {
  const result: { sourceSystem?: string; mapping?: string } = {};
  if (sourceSystem.trim() === "") result.sourceSystem = IMPORT_COPY.sourceSystemRequired;
  const chosen = Object.values(selection).filter((value) => value !== UNMAPPED);
  const missing = data.availableTargetFields
    .filter((field) => field.required && !chosen.includes(field.field))
    .map((field) => field.label);
  if (missing.length > 0) {
    result.mapping = IMPORT_COPY.requiredFieldMissing(missing.join(", "));
    return result;
  }
  const duplicate = data.availableTargetFields.find(
    (field) => chosen.filter((value) => value === field.field).length > 1,
  );
  if (duplicate) result.mapping = IMPORT_COPY.duplicateTarget(duplicate.label);
  return result;
}

function MappingForm({
  batchId,
  version,
  isLocked,
  data,
}: Props & { data: ImportMappingSuggestionResponse }) {
  const queryClient = useQueryClient();
  const [selection, setSelection] = useState(() => initialSelection(data));
  const [sourceSystem, setSourceSystem] = useState("");
  const [errors, setErrors] = useState<{ sourceSystem?: string; mapping?: string }>({});
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  // 매핑 저장은 서버가 CSV를 다시 읽고 매핑 버전을 새로 만드는 무거운 요청이다. 입력 방식(더블 클릭,
  // Enter 자동 반복, 터치)이나 간격과 상관없이 같은 저장이 두 번 나가지 않도록 시간이 아니라 상태로 막는다.
  // 요청 중에는 다시 보내지 않고, 저장에 성공한 같은 내용은 서버 버전이 그대로인 동안 다시 보내지 않는다.
  // 실패하면 기억하지 않으므로 사용자가 다시 시도할 수 있다.
  const inFlight = useRef(false);
  const lastSaved = useRef<{ key: string; version: number } | null>(null);
  const [isChecking, setIsChecking] = useState(false);

  const mutation = useMutation({
    mutationFn: confirmImportMapping,
    onSuccess: async (saved, request) => {
      lastSaved.current = { key: mappingKey(request), version: saved.version };
      setError(undefined);
      setMessage(IMPORT_COPY.mappingSaved);
      await queryClient.invalidateQueries({ queryKey: migrationKeys.batch(batchId) });
      await queryClient.invalidateQueries({ queryKey: migrationKeys.previewAll(batchId) });
    },
    onError: async (caught) => {
      setMessage(undefined);
      setError(describeMigrationError(caught, "매핑을 저장하지 못했습니다."));
      // 다른 탭·사용자가 먼저 바꿨으면 지금 서버의 상세와 미리보기를 다시 받아 그 내용으로 다시 확인받는다.
      if (caught instanceof ApiError && caught.code === "VERSION_CONFLICT") {
        await queryClient.invalidateQueries({ queryKey: migrationKeys.batch(batchId) });
        await queryClient.invalidateQueries({ queryKey: migrationKeys.previewAll(batchId) });
      }
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  async function submit() {
    const problems = validateMapping(data, selection, sourceSystem);
    setErrors(problems);
    setError(undefined);
    setMessage(undefined);
    if (problems.sourceSystem || problems.mapping) return;
    if (inFlight.current) return;
    const request = {
      batchId,
      version,
      body: {
        sourceSystem: sourceSystem.trim(),
        mappings: Object.entries(selection)
          .filter(([, targetField]) => targetField !== UNMAPPED)
          .map(([sourceColumn, targetField]) => ({ sourceColumn, targetField })),
      },
    };
    inFlight.current = true;
    const saved = lastSaved.current;
    if (saved && saved.key === mappingKey(request) && saved.version === version) {
      // 이 화면이 저장한 내용 그대로다. 다른 탭·사용자가 그 뒤에 바꾸지 않았는지 서버 버전을 확인한다.
      // 그대로면 다시 저장하지 않는다. 바뀌었으면 화면이 본 버전으로 보내 서버가 충돌을 알리게 한다.
      setIsChecking(true);
      try {
        const current = await queryClient.fetchQuery({
          queryKey: migrationKeys.batch(batchId),
          queryFn: () => fetchImportBatch(batchId),
          staleTime: 0,
        });
        if (current.version === saved.version) {
          setMessage(IMPORT_COPY.mappingSaved);
          inFlight.current = false;
          return;
        }
      } catch (caught) {
        setError(describeMigrationError(caught, "매핑 상태를 확인하지 못했습니다."));
        inFlight.current = false;
        return;
      } finally {
        setIsChecking(false);
      }
    }
    mutation.mutate(request);
  }

  const confidenceByColumn = new Map(
    data.suggestedMappings.map((item) => [item.sourceColumn, item.confidence]),
  );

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
        disabled={isLocked}
        required
      />
      <div className="overflow-x-auto rounded-control border border-line">
        <table className="w-full min-w-[40rem] border-collapse text-left text-caption">
          <caption className="sr-only">원본 열과 사이로 항목 연결</caption>
          <thead className="bg-surface">
            <tr>
              {["원본 열", "샘플 값", "사이로 항목", "추천"].map((column) => (
                <th key={column} scope="col" className="px-3 py-2 font-semibold text-ink">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.sourceColumns.map((column) => {
              const value = selection[column.name] ?? UNMAPPED;
              const confidence = confidenceByColumn.get(column.name);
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
                      disabled={isLocked}
                      onChange={(event) => {
                        const next = event.target.value;
                        setSelection((current) => ({ ...current, [column.name]: next }));
                        setErrors((current) => ({ ...current, mapping: undefined }));
                      }}
                      className="h-10 w-full rounded-control border border-line bg-surface px-2 text-caption"
                    >
                      <option value={UNMAPPED}>연결 안 함</option>
                      {data.availableTargetFields.map((field) => (
                        <option key={field.field} value={field.field}>
                          {field.label}
                          {field.required ? " (필수)" : ""}
                        </option>
                      ))}
                    </select>
                    {value === UNMAPPED ? (
                      <span className="mt-1 block text-ink-2">
                        연결되지 않은 열은 이전되지 않습니다.
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-ink-2">
                    {confidence === undefined ? (
                      "-"
                    ) : (
                      <StatusBadge tone="teal" label={`${Math.round(confidence * 100)}%`} />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {errors.mapping ? <FormAlert>{errors.mapping}</FormAlert> : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
      {message ? (
        <p role="status" className="text-caption font-semibold text-primary">
          {message}
        </p>
      ) : null}
      <div>
        <Button
          isLoading={mutation.isPending || isChecking}
          disabled={isLocked}
          guardDoubleClick
          onClick={submit}
        >
          매핑 확정하고 미리보기
        </Button>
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
        {(data) => (
          <MappingForm batchId={batchId} version={version} isLocked={isLocked} data={data} />
        )}
      </QueryGate>
    </Card>
  );
}
