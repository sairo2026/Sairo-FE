"use client";

import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ImportBatchStatusResponse } from "@/lib/api/contracts/migration.schema";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { StatusBadge } from "@/shared/components/feedback/page-parts";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { TextField } from "@/shared/components/ui/text-field";
import { ApiError } from "@/shared/api/api-error";
import {
  confirmImportMapping,
  fetchImportBatch,
  fetchVersionedMappingSuggestion,
  selectImportSheet,
} from "../api/migration.api";
import type { ExcludeReasonCode, MappingConfirmWire, MappingSuggestionWire } from "../api/wire";
import {
  adoptNewerBatch,
  migrationKeys,
  useBatchKey,
  useMappingSuggestion,
} from "../hooks/migration-queries";
import { CONTRACT_IMPORT_COPY } from "../model/contract-import";
import { dealSuggestion, needsDealType } from "../model/deal-suggestion";
import type { DealProposal } from "../model/deal-suggestion";
import { IMPORT_COPY, describeMigrationError } from "../model/messages";
import { DealSuggestionPanel } from "./deal-suggestion-panel";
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
  missingDealFields,
  rowHint,
  rowStatus,
  selectableFields,
  supportsExtraInfo,
  validateMapping,
} from "../model/mapping-model";
import { SessionRunningError } from "../api/import-sessions.api";
import {
  mappingWarning,
  completeStandardMapping,
  mappedRecoveryColumns,
} from "../model/standard-mapping";
import type { MappingProblems, MappingState, RowStatus } from "../model/mapping-model";

type Props = {
  onDraftChange: (blocked: boolean) => void;
  batchId: number;
  version: number;
  isLocked: boolean;
  /** 매핑을 보내기 직전의 확인. 지금 저장하면 안 되면 오류를 던져 보내지 않게 한다. */
  beforeSave?: () => Promise<void>;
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

/** 이 배치의 시트 변경 요청(요청 중이거나 그 뒤 처리가 끝나기 전)을 가리킨다. */
function isSheetChangeOf(batchId: number) {
  return (mutation: {
    options: { mutationFn?: unknown };
    state: { variables?: unknown };
  }): boolean =>
    mutation.options.mutationFn === selectImportSheet &&
    (mutation.state.variables as { batchId?: number } | undefined)?.batchId === batchId;
}

function mappingSaveKey(batchId: number) {
  return ["migration", "mapping-save", batchId] as const;
}

function mappingKey(request: { batchId: number; body: MappingConfirmWire }): string {
  const mappings = request.body.mappings
    .map((item) => `${item.sourceColumn}\u0000${item.targetField}`)
    .sort();
  return JSON.stringify([request.batchId, request.body.sourceSystem, mappings]);
}

/** 올린 직후나 시트를 바꾼 뒤(UPLOADED)의 연결은 서버의 추천이고, 그 뒤 상태의 연결은 사용자가 확정한 것이다. */
function isMappingSaved(status: string): boolean {
  return status === "MAPPING" || status === "PREVIEW";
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
  mappingUnavailable,
  onDraftChange,
  batchId,
  version,
  isLocked,
  beforeSave,
  initial,
  baseVersion,
  sourceSystem,
  onSourceSystemChange,
}: Props & {
  mappingUnavailable: boolean;
  initial: Awaited<ReturnType<typeof fetchVersionedMappingSuggestion>>;
  /**
   * 이 폼이 확인받은 배치 버전. 보통은 제안의 버전이다. 이 화면의 시트 변경 뒤 첫 제안이 도착하기 전에 다른 탭이
   * 버전을 더 올렸다면 시트 변경 응답의 버전으로 시작해 충돌 안내와 '최신 매핑 불러오기'가 보이게 한다.
   */
  baseVersion: number;
  /** 원본 시스템 이름은 시트와 상관없는 입력이라 시트를 바꿔 폼이 다시 만들어져도 남도록 위에서 들고 있다. */
  sourceSystem: string;
  onSourceSystemChange: (value: string) => void;
}) {
  const queryClient = useQueryClient();
  const batchKey = useBatchKey(batchId);
  const [data, setData] = useState(initial.suggestion);
  const [draftVersion, setDraftVersion] = useState(baseVersion);
  const [state, setState] = useState<MappingState>(() =>
    initialState(initial.suggestion, isMappingSaved(initial.batch.status)),
  );
  const [errors, setErrors] = useState<MappingProblems>({});
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  // 매핑 저장은 서버가 CSV를 다시 읽고 매핑 버전을 새로 만드는 무거운 요청이다. 입력 방식(더블 클릭,
  // Enter 자동 반복, 터치)이나 간격과 상관없이 같은 저장이 두 번 나가지 않도록 시간이 아니라 상태로 막는다.
  // 요청 중에는 다시 보내지 않고, 저장에 성공한 같은 내용은 서버 버전이 그대로인 동안 다시 보내지 않는다.
  // 실패하면 기억하지 않으므로 사용자가 다시 시도할 수 있다.
  const inFlight = useRef(false);
  // 시트를 바꿔 이 폼이 치워진 뒤에 늦게 도착한 응답이 새 폼의 입력·제안 캐시를 건드리지 않도록 폼의 생존을 기억한다.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // 저장 요청은 폼이 바뀌어도 서버에서는 하나씩 처리되어야 한다. 이전 시트 폼의 저장 응답이 오기 전에는
  // 새 폼도 저장을 보내지 못하게 폼 밖(요청 캐시)의 진행 여부로 막는다.
  const savingElsewhere = useIsMutating({ mutationKey: mappingSaveKey(batchId) }) > 0;
  const [confirmed, setConfirmed] = useState<{ key: string; version: number } | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isReloading, setIsReloading] = useState(false);
  const isStale = draftVersion < version;

  const mutation = useMutation({
    mutationKey: mappingSaveKey(batchId),
    mutationFn: async (request: Parameters<typeof confirmImportMapping>[0]) => {
      await beforeSave?.();
      return confirmImportMapping(request);
    },
    onSuccess: async (saved, request) => {
      setConfirmed({ key: mappingKey(request), version: saved.version });
      setDraftVersion(saved.version);
      setError(undefined);
      setMessage(IMPORT_COPY.mappingSaved);
      await queryClient.invalidateQueries({ queryKey: migrationKeys.batch(batchId) });
    },
    onError: async (caught, request) => {
      setMessage(undefined);
      setError(
        caught instanceof SessionRunningError
          ? IMPORT_COPY.mappingLockedByRun
          : (sensitiveSaveMessage(caught, request, data) ??
              describeMigrationError(caught, "매핑을 저장하지 못했습니다.")),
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
    if (
      isLocked ||
      inFlight.current ||
      queryClient.isMutating({ mutationKey: mappingSaveKey(batchId) })
    ) {
      return;
    }
    inFlight.current = true;
    setIsReloading(true);
    setError(undefined);
    setMessage(undefined);
    try {
      const latest = await fetchVersionedMappingSuggestion(batchId);
      // 요청 뒤 시트가 바뀌어 이 폼이 치워졌거나 시트 변경 요청이 진행 중이면 이 응답은 곧 옛 시트의 것이 된다.
      // 제안 캐시도 입력도 건드리지 않는다(시트 변경이 실패하면 사용자가 다시 불러오면 된다).
      if (!alive.current || queryClient.isMutating({ predicate: isSheetChangeOf(batchId) }) > 0) {
        return;
      }
      queryClient.setQueryData<typeof latest>(migrationKeys.suggestion(batchId), (previous) =>
        previous && previous.batch.version > latest.batch.version ? previous : latest,
      );
      adoptNewerBatch(queryClient, batchKey, latest.batch);
      setData(latest.suggestion);
      setDraftVersion(latest.batch.version);
      setEdited(false);
      setEditedColumns(new Set());
      setConfirmed(null);
      setState(initialState(latest.suggestion, isMappingSaved(latest.batch.status)));
      onSourceSystemChange("");
      setErrors({});
    } catch (caught) {
      if (alive.current)
        setError(describeMigrationError(caught, "최신 매핑을 불러오지 못했습니다."));
    } finally {
      if (alive.current) setIsReloading(false);
      inFlight.current = false;
    }
  }

  const warning = mappingWarning(data, state, initial.batch.targetType);
  // 이전 미리보기에서 실행해 버리지 않도록 변경된 열·출처와 실제 저장 응답을 비교한다.
  const draftKey = mappingKey({ batchId, body: buildMappingBody(state, sourceSystem) });
  const [edited, setEdited] = useState(false);
  const isRecovery = !!mappedRecoveryColumns(data, initial.batch.targetType);
  const [editedColumns, setEditedColumns] = useState<ReadonlySet<string>>(new Set());
  const standard = completeStandardMapping(data, state, initial.batch.targetType, editedColumns);
  const blocked =
    mappingUnavailable ||
    isStale ||
    isReloading ||
    data.availableTargetFields.length === 0 ||
    Boolean(warning) ||
    (edited && (!confirmed || confirmed.key !== draftKey));
  useLayoutEffect(() => {
    onDraftChange(blocked);
    return () => onDraftChange(true);
  }, [blocked, onDraftChange]);

  async function submit() {
    if (
      isLocked ||
      mappingUnavailable ||
      draftVersion !== version ||
      inFlight.current ||
      queryClient.isMutating({ mutationKey: mappingSaveKey(batchId) }) > 0
    ) {
      return;
    }
    const problems = validateMapping(data, state, sourceSystem, IMPORT_COPY);
    setErrors(problems);
    setError(undefined);
    setMessage(undefined);
    if (problems.sourceSystem || problems.mapping || problems.excluded || warning) return;
    const request = {
      batchId,
      version: draftVersion,
      body: buildMappingBody(state, sourceSystem),
    };
    inFlight.current = true;
    const saved = confirmed;
    if (saved && saved.key === mappingKey(request) && saved.version === draftVersion) {
      // 이 화면이 저장한 내용 그대로다. 다른 탭·사용자가 그 뒤에 바꾸지 않았는지 서버 버전을 확인한다.
      // 그대로면 다시 저장하지 않는다. 바뀌었으면 최신 매핑을 다시 확인받는다.
      setIsChecking(true);
      try {
        const current = await fetchImportBatch(batchId);
        if (current.version === saved.version) {
          setMessage(IMPORT_COPY.mappingSaved);
        } else {
          adoptNewerBatch(queryClient, batchKey, current);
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
  const dealFields = missingDealFields(data);
  const fields = selectableFields(data);
  const reasonOptions = excludeReasonOptions(data);
  const isContract = fields.some(({ field }) => field.startsWith("contract"));

  function connect(items: DealProposal[]) {
    setState((current) => ({
      ...current,
      selection: {
        ...current.selection,
        ...Object.fromEntries(items.map(({ column, field }) => [column, field])),
      },
    }));
    setErrors((current) => ({ ...current, mapping: undefined, excluded: undefined }));
    setError(undefined);
    setMessage("고른 열을 연결했습니다. 아래 표를 확인한 뒤 매핑을 확정해 주세요.");
  }

  if (data.availableTargetFields.length === 0) {
    return <FormAlert>{IMPORT_COPY.noTargetFields}</FormAlert>;
  }

  return (
    <div className="flex flex-col gap-5" onChangeCapture={() => setEdited(true)}>
      <TextField
        label={IMPORT_COPY.sourceSystemLabel}
        placeholder="예시 · 사무소 고객 장부"
        value={sourceSystem}
        onValueChange={(value) => {
          onSourceSystemChange(value);
          setErrors((current) => ({ ...current, sourceSystem: undefined }));
        }}
        error={errors.sourceSystem}
        hint={IMPORT_COPY.sourceSystemHint}
        maxLength={50}
        disabled={isLocked || isReloading}
        required
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-caption text-ink-2">
          같은 장부의 파일에는 같은 출처를 사용하세요.
        </span>
        {["사무소 고객 장부", "사무소 매물 장부"].map((name) => (
          <Button
            key={name}
            variant="outlined"
            size="sm"
            disabled={isLocked || isReloading || sourceSystem.trim() !== ""}
            onClick={() => {
              setEdited(true);
              onSourceSystemChange(name);
              setErrors((current) => ({ ...current, sourceSystem: undefined }));
            }}
          >
            {name}
          </Button>
        ))}
      </div>
      <p className="text-caption text-ink-2">{IMPORT_COPY.scoreMeaning}</p>
      <p className="text-caption text-ink-2">
        {preserves
          ? isContract
            ? CONTRACT_IMPORT_COPY.preserveDefaultHint
            : IMPORT_COPY.preserveDefaultHint
          : IMPORT_COPY.legacyUnmappedHint}
      </p>
      {warning ? <FormAlert>{warning}</FormAlert> : null}
      {initial.batch.targetType === "PROPERTY" &&
      !data.sourceColumns.some((column) => state.selection[column.name] === "propertyAddress") ? (
        <FormAlert variant="notice">
          기본주소에 연결한 열이 없습니다. 주소가 없는 매물은 임시저장되고 방문 후보에 나타나지
          않습니다. 주소가 있는 열을 기본주소에 연결하거나, 초안으로 가져온 뒤 매물에서 보완하세요.
        </FormAlert>
      ) : null}
      {standard ? (
        <div>
          <Button
            size="sm"
            variant="outlined"
            disabled={isLocked || isReloading || isStale || savingElsewhere}
            onClick={() => {
              setEdited(true);
              setState(standard);
              setErrors({});
              setError(undefined);
              setMessage(
                "표준 양식의 열을 연결했습니다. 각 항목과 원본 시스템 이름을 확인한 뒤 매핑을 확정하세요.",
              );
            }}
          >
            {isRecovery ? "회수본의 미연결 열 채우기" : "표준 양식의 미연결 열 채우기"}
          </Button>
        </div>
      ) : null}
      {dealFields.length > 0 ? (
        <FormNotice announce={false}>
          {IMPORT_COPY.propertyFieldsMissing(dealFields, preserves)}
        </FormNotice>
      ) : null}
      <DealSuggestionPanel
        suggestion={dealSuggestion(data, state)}
        preserves={preserves}
        disabled={isLocked || isReloading}
        onApply={connect}
      />
      {needsDealType(state) ? (
        <FormNotice>
          거래유형 없이 금액만 연결하면 금액이 있는 줄이 모두 오류가 됩니다. 거래유형도 연결해
          주세요.
        </FormNotice>
      ) : null}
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
                        setEditedColumns((current) => new Set(current).add(column.name));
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
                      {preserves ? <option value={EXCLUDE}>제외(가져오지 않음)</option> : null}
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
            disabled={isLocked || mutation.isPending || isChecking || savingElsewhere}
            guardDoubleClick
            onClick={reloadMapping}
          >
            최신 매핑 불러오기
          </Button>
        ) : (
          <Button
            key="save"
            isLoading={mutation.isPending || isChecking || isReloading}
            disabled={
              Boolean(warning) ||
              isLocked ||
              mappingUnavailable ||
              draftVersion !== version ||
              (savingElsewhere && !mutation.isPending)
            }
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

/**
 * 이 화면이 시트를 바꿔 서버가 알려 준 새 배치 버전. 시트 변경 응답은 이 화면의 시트 선택기만 캐시에 남기므로
 * 다른 탭·사용자의 변경과 구분된다. 업로드 직후의 버전(최초 값)도 같은 곳에 있지만 제안의 버전보다 높지는 않다.
 */
function useOwnSheetChangeVersion(batchId: number): number | undefined {
  const query = useQuery<ImportBatchStatusResponse | undefined>({
    queryKey: migrationKeys.sheets(batchId),
    queryFn: () => undefined,
    enabled: false,
  });
  return query.data?.version;
}

function useSheetChanging(batchId: number): boolean {
  return useIsMutating({ predicate: isSheetChangeOf(batchId) }) > 0;
}

export function MappingPanel({ batchId, version, isLocked, onDraftChange, beforeSave }: Props) {
  const query = useMappingSuggestion(batchId, true);
  const ownSheetVersion = useOwnSheetChangeVersion(batchId);
  // 패널이 열릴 때 이미 캐시에 있던 값(업로드 응답 등)은 이 화면의 시트 변경이 아니므로 기다리는 기준으로 쓰지 않는다.
  const [openedWithSheetVersion] = useState(ownSheetVersion);
  const sheetChanged = ownSheetVersion !== undefined && ownSheetVersion !== openedWithSheetVersion;
  const sheetChanging = useSheetChanging(batchId);
  const [sourceSystem, setSourceSystem] = useState("");
  const wrapperRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  // 시트를 바꾸는 동안 패널 입력과 시트 선택 상자는 비활성화되어 키보드 초점을 잃는다(선택 상자의 비활성화는 이
  // 패널보다 한 번 늦게 그려지므로 이 시점에는 아직 켜져 있다). 비활성화될 요소(패널 입력, 시트 선택 상자)에 초점이 있었다면 이 상태 영역으로 옮겨 두고, 변경이 끝나면 처음 초점이 있던 곳으로 돌려준다
  // (성공이든 실패든 같다). 그 요소가 사라졌다면(성공 뒤 새로 세워진 폼의 입력) 상태 영역에 둔다.
  const focusOrigin = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const status = statusRef.current;
    const active = document.activeElement;
    if (sheetChanging) {
      if (
        active &&
        active !== status &&
        (wrapperRef.current?.contains(active) || active instanceof HTMLSelectElement)
      ) {
        focusOrigin.current = active;
        status?.focus();
      }
      return;
    }
    const origin = focusOrigin.current;
    focusOrigin.current = null;
    if (origin?.isConnected && (active === status || active === document.body)) {
      (origin as HTMLElement).focus();
    }
  }, [sheetChanging]);
  // 첫 제안을 받는 중에 시트를 바꾸면 무효화가 진행 중이던 옛 조회를 그대로 이어 쓰므로 옛 버전의 응답이 늦게 올 수 있다.
  // 시트 변경이 끝났는데도 제안이 변경 버전에 못 미치고 조회도 멈춰 있으면 한 번 자동으로 다시 읽고,
  // 그래도 못 미치면 버튼으로 다시 읽게 한다(로딩에 갇히지 않는다).
  const retriedFor = useRef<number | null>(null);
  const suggestionVersion = query.data?.batch.version;
  const { isFetching, refetch } = query;
  // 새 시트의 최초 제안만 최신 응답으로 제한한다. 이미 연 폼은 백그라운드 조회 중에도 유지한다.
  const [openedVersion, setOpenedVersion] = useState(openedWithSheetVersion);
  const awaitingSheet = sheetChanged && openedVersion !== ownSheetVersion;
  const ready =
    awaitingSheet &&
    query.isSuccess &&
    !isFetching &&
    !query.isPlaceholderData &&
    suggestionVersion !== undefined &&
    suggestionVersion >= ownSheetVersion &&
    !sheetChanging;
  if (ready) setOpenedVersion(ownSheetVersion);
  const conflict =
    awaitingSheet && query.error instanceof ApiError && query.error.code === "VERSION_CONFLICT";
  const shouldRefresh =
    awaitingSheet && !ready && (conflict || (query.isSuccess && !query.isPlaceholderData));
  useEffect(() => {
    if (!shouldRefresh || sheetChanging || isFetching) return;
    if (retriedFor.current === ownSheetVersion) return;
    retriedFor.current = ownSheetVersion ?? null;
    void refetch();
  }, [shouldRefresh, sheetChanging, isFetching, refetch, ownSheetVersion]);

  const manualRetry = useRef(false);
  const [retryCount, setRetryCount] = useState(0);
  const retryRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!manualRetry.current || isFetching) return;
    manualRetry.current = false;
    if (document.activeElement === statusRef.current || document.activeElement === document.body) {
      (retryRef.current?.querySelector("button") ?? statusRef.current)?.focus();
    }
  }, [isFetching, awaitingSheet, conflict, retryCount]);
  const retryPanel =
    isFetching || sheetChanging ? (
      <PageSkeleton label="새 시트의 매핑 제안을 불러오는 중입니다." />
    ) : (
      <div ref={retryRef} className="flex flex-col items-start gap-3">
        <p role="status" className="text-caption text-ink-2">
          새 시트의 매핑 제안을 아직 받지 못했습니다.
        </p>
        <Button
          onClick={() => {
            manualRetry.current = true;
            statusRef.current?.focus();
            void refetch().finally(() => setRetryCount((count) => count + 1));
          }}
        >
          새 시트 매핑 제안 다시 불러오기
        </Button>
      </div>
    );
  return (
    <Card title="매핑 검토">
      <p className="mb-4 text-caption text-ink-2">
        올린 파일의 열이 사이로의 어떤 항목인지 확인합니다. 추천은 참고용이며 바꿀 수 있습니다.{" "}
        {IMPORT_COPY.mappingRequiredHint}
      </p>
      <div ref={wrapperRef}>
        <p
          ref={statusRef}
          role="status"
          tabIndex={-1}
          className={sheetChanging ? "mb-4 text-caption font-semibold text-ink" : "sr-only"}
        >
          {sheetChanging
            ? "시트를 바꾸는 중입니다. 새 시트의 열이 나타날 때까지 잠시 기다려 주세요."
            : ""}
        </p>
        {conflict ? (
          retryPanel
        ) : (
          <QueryGate query={query} loadingLabel="매핑 제안을 불러오는 중입니다.">
            {(initial) =>
              // 이 화면의 시트 변경이 성공한 직후에는 화면에 있는 제안이 옛 시트의 열이다. 변경 응답이 알려 준 새 배치
              // 버전에 이를 때까지(제안은 서버 버전이 올라간 뒤에 읽은 것만 그 버전 이상이 된다) 옛 열과 충돌 안내를 보이지
              // 않는다. 도착하면 이 화면이 바꾼 버전을 key로 삼아 그 제안으로 폼을 새로 세운다. 그 사이 다른 탭이 버전을 더
              // 올렸다면 폼은 변경 응답의 버전으로 시작해 기존 충돌 안내가 뜬다. 시트를 바꾸지 않은 입력 중의 충돌은 key가
              // 그대로여서 기존대로 안내한다.
              awaitingSheet ? (
                query.isError ? (
                  <p role="status" className="text-caption text-ink-2">
                    새 시트의 매핑 제안을 불러오지 못했습니다. 다시 불러오면 새 시트의 열이
                    나타납니다.
                  </p>
                ) : (
                  retryPanel
                )
              ) : (
                <MappingForm
                  key={ownSheetVersion ?? 0}
                  batchId={batchId}
                  version={version}
                  isLocked={isLocked || sheetChanging}
                  beforeSave={beforeSave}
                  mappingUnavailable={query.isError || query.isPlaceholderData || sheetChanging}
                  initial={initial}
                  baseVersion={sheetChanged ? ownSheetVersion : initial.batch.version}
                  sourceSystem={sourceSystem}
                  onDraftChange={onDraftChange}
                  onSourceSystemChange={setSourceSystem}
                />
              )
            }
          </QueryGate>
        )}
      </div>
    </Card>
  );
}
