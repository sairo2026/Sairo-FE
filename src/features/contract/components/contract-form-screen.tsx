"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { ContractDetailResponse } from "@/lib/api/contracts/contract.schema";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value";
import { useUnsavedChangesGuard } from "@/shared/hooks/use-unsaved-changes-guard";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Button } from "@/shared/components/ui/button";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { FieldLabel, OfficeFieldScope } from "@/shared/components/ui/field-label";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SelectField } from "@/shared/components/ui/select-field";
import type { SelectOption } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { fieldErrorMap } from "@/shared/lib/api-messages";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import {
  createDraft,
  createSignedContract,
  deleteDraft,
  signDraft,
  updateDraft,
} from "../api/contract.api";
import {
  contractKeys,
  useContract,
  useContractProperty,
  usePropertyChoices,
} from "../hooks/contract-queries";
import {
  emptyContractForm,
  formFromDetail,
  toCreateRequest,
  toDraftCreateRequest,
  toDraftUpdateRequest,
  validateContractForm,
} from "../model/form";
import type { ContractFormValues } from "../model/form";
import { describeContractError } from "../model/messages";
import { CONTRACT_ENTRY_COPY } from "@/shared/legal/notice-copy";
import { ContractFields } from "./contract-fields";

/** 매물 검색은 두 글자부터, 입력이 멈춘 뒤에만 서버에 묻는다(한 글자는 결과가 너무 넓다). */
const PROPERTY_SEARCH_MIN_LENGTH = 2;
const PROPERTY_SEARCH_DELAY_MS = 280;

function FormBody({
  propertyId,
  contract,
}: {
  propertyId: number | null;
  contract: ContractDetailResponse | null;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const [pickedProperty, setPickedProperty] = useState(propertyId ? String(propertyId) : "");
  const targetPropertyId =
    contract?.propertyId ?? (pickedProperty === "" ? null : Number(pickedProperty));
  const property = useContractProperty(targetPropertyId);
  const [propertyKeyword, setPropertyKeyword] = useState("");
  const [pickedLabel, setPickedLabel] = useState("");
  const propertyTerm = propertyKeyword.trim();
  const settledTerm = useDebouncedValue(propertyTerm, PROPERTY_SEARCH_DELAY_MS);
  // 실제로 서버에 보내는 검색어다. 입력을 모두 지우면 검색어 없는 처음 목록으로 돌아가고, 두 글자 이상이
  // 입력이 멈춘 뒤에도 그대로일 때만 새로 검색한다. 그 사이(입력 중이거나 한 글자일 때)에는 마지막으로
  // 보낸 검색어를 유지해 오래된 검색어로 다시 요청하지도, 결과를 비우지도 않는다.
  const [requestTerm, setRequestTerm] = useState("");
  let nextRequestTerm: string | null = null;
  if (propertyTerm === "") nextRequestTerm = "";
  else if (propertyTerm.length >= PROPERTY_SEARCH_MIN_LENGTH && settledTerm === propertyTerm) {
    nextRequestTerm = propertyTerm;
  }
  if (nextRequestTerm !== null && nextRequestTerm !== requestTerm) {
    setRequestTerm(nextRequestTerm);
  }
  const properties = usePropertyChoices(
    { keyword: requestTerm || undefined, page: 0, size: 100 },
    propertyId === null && contract === null,
  );
  // 입력이 멈추길 기다리는 중이거나 조회가 진행 중인 동안(처음 목록을 다시 받는 중 포함)은 받은 값을 보이지 않는다.
  const searchWaiting =
    (propertyTerm.length >= PROPERTY_SEARCH_MIN_LENGTH && requestTerm !== propertyTerm) ||
    properties.isFetching;
  // 화면에 보이는 목록·오류가 지금 입력에 대한 것인지. 두 글자 이상이면 확정된 검색어가 입력과 같을 때, 비었거나 한 글자면 처음 목록일 때다.
  // 아니면(예: '국민'을 요청한 뒤 '국'으로 줄임) 오류 화면과 다시 검색은 입력이 아니라 이전 검색어에 대한 것이므로 보이지 않는다.
  const requestAligned =
    propertyTerm.length >= PROPERTY_SEARCH_MIN_LENGTH
      ? requestTerm === propertyTerm
      : requestTerm === "";
  const searchFailed =
    properties.isError && !properties.isFetching && !searchWaiting && requestAligned;
  // 안내(결과 없음·더 있음)와 선택 가능 여부는 이 한 값으로 정한다: 방금 성공적으로 받았고, 진행 중인 조회가 없고,
  // 이전 검색어의 값(placeholder)이 아니며, 지금 입력과 정렬된 응답일 때만 믿는다.
  const fresh =
    properties.isSuccess &&
    !properties.isFetching &&
    !properties.isPlaceholderData &&
    requestAligned &&
    !searchWaiting;
  // 화면에 남아 있는 결과가 방금 성공적으로 받은 지금 검색어의 결과가 아닐 때는 이미 고른 매물 말고는 고를 수 없게 막는다.
  // (입력이 멈추길 기다리는 중, 새 요청이나 같은 검색어 재조회 진행 중, 재조회 실패로 오류를 보이는 중,
  // 이전 검색어 결과가 남은 경우, 한 글자로 줄인 경우)
  const choicesStale =
    searchWaiting ||
    properties.isFetching ||
    properties.isError ||
    properties.isPlaceholderData ||
    (propertyTerm.length === 1 && requestTerm !== "");
  const [values, setValues] = useState<ContractFormValues>(() =>
    contract ? formFromDetail(contract) : emptyContractForm(),
  );
  const [version, setVersion] = useState(contract?.version ?? 0);
  // 저장에 쓰이는 매물(선택한 값)도 입력 상태이므로 값 입력과 함께 비교한다.
  const formState = { values, pickedProperty };
  const { markSaved } = useUnsavedChangesGuard(formState);
  const submitted = useRef(formState);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [reviewSavedDraft, setReviewSavedDraft] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  function fail(error: unknown, fallback: string) {
    setErrors((current) => ({ ...current, ...fieldErrorMap(error) }));
    setFormError(describeContractError(error, fallback));
  }

  async function finish(contractId: number) {
    // 저장한 값이 새 기준이다. 목록을 갱신하고 이동하는 사이 새로고침해도 저장된 내용에 경고하지 않는다.
    markSaved(submitted.current);
    await queryClient.invalidateQueries({ queryKey: contractKeys.all });
    router.push(`/contracts/${contractId}`);
  }

  const saveDraft = useMutation({
    mutationFn: async () => {
      submitted.current = formState;
      if (contract) {
        const saved = await updateDraft(contract.contractId, version, toDraftUpdateRequest(values));
        setVersion(saved.version);
        markSaved(submitted.current);
        return saved.contractId;
      }
      if (targetPropertyId === null) throw new Error("매물을 선택해 주세요.");
      const created = await createDraft(targetPropertyId, toDraftCreateRequest(values));
      return created.contractId;
    },
    onSuccess: finish,
    onError: (error) => fail(error, "초안을 저장하지 못했습니다."),
  });

  const sign = useMutation({
    mutationFn: async () => {
      submitted.current = formState;
      if (contract) {
        const saved = await updateDraft(contract.contractId, version, toDraftUpdateRequest(values));
        setVersion(saved.version);
        // 초안은 이미 서버에 저장됐다. 이어지는 체결이 실패해도 저장된 값에는 이탈 경고를 띄우지 않는다.
        markSaved(submitted.current);
        try {
          const signed = await signDraft(contract.contractId, saved.version);
          return signed.contractId;
        } catch (error) {
          setReviewSavedDraft(true);
          await queryClient.invalidateQueries({
            queryKey: contractKeys.detail(contract.contractId),
          });
          throw error;
        }
      }
      if (targetPropertyId === null) throw new Error("매물을 선택해 주세요.");
      const created = await createSignedContract(targetPropertyId, toCreateRequest(values));
      return created.contractId;
    },
    onSuccess: finish,
    onError: (error) => fail(error, "체결 등록하지 못했습니다."),
  });

  const remove = useMutation({
    mutationFn: () => deleteDraft(contract?.contractId ?? 0),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: contractKeys.all });
      router.push("/contracts");
    },
    onError: (error) => {
      setConfirmDelete(false);
      fail(error, "초안을 삭제하지 못했습니다.");
    },
  });

  function submit(mode: "draft" | "sign") {
    if (reviewSavedDraft) return;
    const next = validateContractForm(values, mode, {
      requireManager: contract === null,
      original: contract,
    });
    if (targetPropertyId === null) next.propertyId = "매물을 선택해 주세요.";
    setErrors(next);
    if (Object.keys(next).length > 0) {
      setFormError("입력값을 확인해 주세요.");
      return;
    }
    setFormError(undefined);
    if (mode === "draft") saveDraft.mutate();
    else sign.mutate();
  }

  const busy = saveDraft.isPending || sign.isPending || remove.isPending;
  const writeDisabled = busy || isReadOnly || reviewSavedDraft;
  const propertyOptions: SelectOption[] = (properties.data?.items ?? []).map((item) => ({
    value: String(item.propertyId),
    label: item.address ? `${item.name} · ${item.address}` : item.name,
    isDisabled: choicesStale && String(item.propertyId) !== pickedProperty,
  }));
  if (pickedProperty !== "" && !propertyOptions.some((item) => item.value === pickedProperty)) {
    propertyOptions.unshift({
      value: pickedProperty,
      label: pickedLabel || `매물 ${pickedProperty}`,
    });
  }
  // 새 결과를 기다리는 동안에는 이전 검색어의 결과가 남아 있으므로 그 결과로 안내하지 않는다.
  let propertyHint: string | undefined;
  if (propertyTerm.length === 1) {
    propertyHint =
      requestTerm !== ""
        ? "두 글자 이상 입력하면 검색합니다. 지금 목록은 이전 검색어의 결과라 새 검색어가 확정된 뒤에 고를 수 있습니다."
        : "두 글자 이상 입력하면 검색합니다.";
  } else if (searchWaiting) {
    propertyHint = "매물을 찾는 중입니다.";
  } else if (fresh && requestTerm !== "" && properties.data?.items.length === 0) {
    propertyHint = "검색어에 맞는 매물이 없습니다. 이름이나 주소를 바꿔 찾아 주세요.";
  } else if (fresh && properties.data?.hasNext) {
    propertyHint = `매물이 더 있습니다. 앞의 ${properties.data?.items.length ?? 0}건을 표시합니다. 이름이나 주소로 찾아 주세요.`;
  }

  return (
    <OfficeFieldScope>
      <div className="flex max-w-[1075px] flex-col gap-6">
        <PageHeader
          title={contract ? "계약 초안 수정" : "계약 등록"}
          description="초안으로 임시 저장하거나 필수값을 모두 채워 체결 등록합니다."
        />
        <FormNotice>{CONTRACT_ENTRY_COPY.parties}</FormNotice>
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        {contract && reviewSavedDraft ? (
          <FormNotice>
            초안은 저장했습니다.{" "}
            <Link
              href={`/contracts/${contract.contractId}`}
              className="font-semibold text-primary hover:underline"
            >
              계약 상세에서 현재 상태 확인
            </Link>
          </FormNotice>
        ) : null}
        <fieldset className="flex min-w-0 flex-col gap-3">
          <FieldLabel as="legend">매물</FieldLabel>
          {propertyId !== null || contract ? (
            <p className="text-body text-ink">
              {property.data ? (
                <Link
                  href={`/properties/${property.data.propertyId}`}
                  className="font-semibold text-primary hover:underline"
                >
                  {property.data.name}
                  {property.data.address ? ` · ${property.data.address}` : ""}
                </Link>
              ) : (
                "매물 정보를 불러오는 중입니다."
              )}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <TextField
                label="매물 검색"
                value={propertyKeyword}
                onValueChange={setPropertyKeyword}
                placeholder="매물명이나 주소로 찾기"
                maxLength={100}
              />
              <SelectField
                label="매물 선택"
                required
                value={pickedProperty}
                options={propertyOptions}
                placeholder="계약할 매물 선택"
                onValueChange={(value) => {
                  if (choicesStale && value !== "" && value !== pickedProperty) return;
                  setPickedProperty(value);
                  const found = propertyOptions.find((item) => item.value === value);
                  if (found) setPickedLabel(found.label);
                }}
                error={errors.propertyId}
              />
              {searchFailed ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p role="alert" className="text-caption text-danger">
                    매물을 찾는 중 문제가 발생했습니다.
                  </p>
                  <Button
                    type="button"
                    variant="outlined"
                    size="sm"
                    onClick={() => {
                      if (requestAligned) void properties.refetch();
                    }}
                  >
                    매물 다시 검색
                  </Button>
                </div>
              ) : null}
              <div aria-live="polite">
                {!searchFailed && propertyHint ? (
                  <p className="text-caption text-ink-2">{propertyHint}</p>
                ) : null}
              </div>
            </div>
          )}
        </fieldset>
        <ContractFields
          values={values}
          onChange={setValues}
          errors={errors}
          managerOptional={contract !== null}
        />
        <div className="flex flex-wrap justify-start gap-2">
          {contract ? (
            <Button variant="ghost" disabled={writeDisabled} onClick={() => setConfirmDelete(true)}>
              초안 삭제
            </Button>
          ) : null}
          <Button
            variant="outlined"
            isLoading={saveDraft.isPending}
            disabled={writeDisabled}
            onClick={() => submit("draft")}
          >
            초안 저장
          </Button>
          <Button
            isLoading={sign.isPending}
            disabled={writeDisabled}
            onClick={() => submit("sign")}
          >
            체결 등록
          </Button>
        </div>
        <ConfirmDialog
          isOpen={confirmDelete}
          title="초안 삭제"
          message="이 계약 초안을 삭제하시겠습니까? 당사자 입력값과 함께 완전히 삭제되며 되돌릴 수 없습니다."
          confirmLabel="삭제"
          isPending={remove.isPending}
          onConfirm={() => remove.mutate()}
          onCancel={() => setConfirmDelete(false)}
        />
      </div>
    </OfficeFieldScope>
  );
}

export function ContractCreateScreen({ propertyId }: { propertyId: number | null }) {
  const { role } = useOfficeAccess();
  if (role === "DEPUTY") return <ErrorScreen kind="forbidden" />;
  return <FormBody propertyId={propertyId} contract={null} />;
}

export function ContractDraftEditScreen({ contractId }: { contractId: number }) {
  const { role } = useOfficeAccess();
  const query = useContract(contractId, role !== "DEPUTY");
  if (role === "DEPUTY") return <ErrorScreen kind="forbidden" />;
  return (
    <QueryGate query={query} loadingLabel="계약 정보를 불러오는 중입니다.">
      {(detail) =>
        detail.contractStatus !== "DRAFT" ? (
          <div className="flex flex-col gap-4">
            <PageHeader title="계약 초안 수정" />
            <FormNotice>
              체결된 계약은 초안으로 수정할 수 없습니다. 핵심정보 오기록은 정정으로 처리합니다.
            </FormNotice>
            <Link
              href={`/contracts/${contractId}`}
              className="font-semibold text-primary hover:underline"
            >
              계약 상세로 이동
            </Link>
          </div>
        ) : (
          <FormBody propertyId={detail.propertyId} contract={detail} />
        )
      }
    </QueryGate>
  );
}
