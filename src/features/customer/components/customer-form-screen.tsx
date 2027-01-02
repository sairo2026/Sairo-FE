"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { CustomerDetail } from "../api/wire";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { CustomerConsentNotice } from "@/features/subprocessing/components/customer-consent-notice";
import { useUnsavedChangesGuard } from "@/shared/hooks/use-unsaved-changes-guard";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { RecordEditGate } from "@/shared/components/feedback/record-permission";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { FieldLabel, OfficeFieldScope } from "@/shared/components/ui/field-label";
import { Modal } from "@/shared/components/ui/modal";
import { PageHeader } from "@/shared/components/ui/page-header";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { RadioGroup, SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useRecordPermission } from "@/shared/session/record-permission";
import { useRecordScope } from "@/shared/session/record-scope";
import { subscribeSessionChanges } from "@/shared/session/session-broadcast";
import { OVERLAP_NOTICE, describeScopeDenied } from "@/shared/lib/record-scope-copy";
import { normalizeContactNumber } from "@/shared/lib/format";
import { createCustomer, updateCustomer } from "../api/customer.api";
import { customerKeys, useCustomerDetail } from "../hooks/customer-queries";
import { useDuplicateCustomerHint } from "../hooks/use-duplicate-customer-hint";
import {
  EMPTY_CUSTOMER_FORM,
  formFromDetail,
  toCreateRequest,
  toUpdateRequest,
  validateCustomerForm,
} from "../model/form";
import type { CustomerFormErrors, CustomerFormField, CustomerFormValues } from "../model/form";
import {
  CUSTOMER_ROLE_LABEL,
  CUSTOMER_ROLE_TONE,
  PROCESSING_BASES,
  PROCESSING_BASIS_LABEL,
  isCustomerRole,
} from "../model/labels";
import { CUSTOMER_COLLECTION_COPY } from "../model/legal-copy";
import { describeCustomerError, fieldErrorMap, isApiCode } from "../model/messages";

type DuplicateItem = {
  customerId: number;
  name: string;
  phone: string | null;
  roles: string[];
  deletedAt: string | null;
};

const FORM_GRID_CLASS =
  "grid grid-cols-1 gap-x-[45px] gap-y-[30px] lg:grid-cols-[repeat(2,minmax(0,510px))]";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex max-w-[1065px] flex-col gap-5 pt-4">
      <h2 className="text-h3 font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function TextAreaField({
  label,
  hint,
  placeholder,
  value,
  onValueChange,
  error,
}: {
  label: string;
  hint?: string;
  placeholder?: string;
  value: string;
  onValueChange: (value: string) => void;
  error?: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {hint ? <p className="text-caption text-ink-2">{hint}</p> : null}
      </div>
      <textarea
        id={id}
        rows={1}
        placeholder={placeholder}
        value={value}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onValueChange(event.target.value)}
        className="min-h-[58px] rounded-control border border-line bg-surface px-5 py-4 text-body font-medium text-ink focus:border-primary focus:bg-white"
      />
      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function DuplicateBadges({ item }: { item: DuplicateItem }) {
  return (
    <>
      {item.roles.map((role) =>
        isCustomerRole(role) ? (
          <Badge
            key={role}
            tone={CUSTOMER_ROLE_TONE[role]}
            className="h-7 min-w-[64px] px-3 text-caption"
          >
            {CUSTOMER_ROLE_LABEL[role]}
          </Badge>
        ) : null,
      )}
      {item.deletedAt ? (
        <Badge tone="gray" className="h-7 min-w-[56px] px-3 text-caption">
          보관됨
        </Badge>
      ) : null}
    </>
  );
}

const HINT_LIST_LIMIT = 5;

/**
 * 이름과 연락처를 입력하는 중에 보이는 같은 고객 안내. 이름과 연락처가 모두 같은 고객만 찾으므로 없다는 것은 보여 주지 않는다
 * (조금이라도 다르면 찾지 못한다). 연락처는 방금 입력한 값이라 다시 보이지 않고, 자동으로 합치지 않는다.
 */
function DuplicateHint({ items, isOverlapped }: { items: DuplicateItem[]; isOverlapped: boolean }) {
  const shown = items.slice(0, HINT_LIST_LIMIT);
  return (
    <>
      <p role="status" className="sr-only">
        {items.length > 0 ? `같은 이름·연락처의 고객이 ${items.length}명 있습니다.` : ""}
      </p>
      {isOverlapped ? (
        <div className="lg:col-span-2">
          <FormNotice>{OVERLAP_NOTICE}</FormNotice>
        </div>
      ) : null}
      {items.length > 0 ? (
        <div className="flex flex-col gap-3 rounded-card-flat bg-surface px-5 py-4 lg:col-span-2">
          <p className="text-body font-semibold text-ink">같은 이름·연락처의 고객이 있습니다</p>
          <p className="text-caption text-ink-2">
            이미 등록된 고객일 수 있습니다. 자동으로 합치지 않으며 등록할 때 한 번 더 확인합니다.
            이름과 연락처가 모두 같은 고객만 찾으며(띄어쓰기·대소문자 차이는 무시하고, 보조 연락처와
            합쳐진 기록도 비교합니다) 표시된 이름이 입력과 조금 다를 수 있습니다.
          </p>
          <ul className="flex flex-col gap-2">
            {shown.map((item) => (
              <li key={item.customerId} className="flex flex-wrap items-center gap-2">
                <strong>{item.name}</strong>
                <DuplicateBadges item={item} />
                <Link
                  href={`/customers/${item.customerId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${item.name} 기존 고객 보기 (새 탭)`}
                  className="text-caption font-semibold text-primary underline clickable-link"
                >
                  기존 고객 보기
                </Link>
              </li>
            ))}
          </ul>
          {items.length > shown.length ? (
            <p className="text-caption text-ink-2">
              그 밖에 {items.length - shown.length}명이 더 있습니다.
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function DuplicateDialog({
  items,
  isOverlapped,
  isPending,
  onUseExisting,
  onCreateNew,
  onClose,
}: {
  items: DuplicateItem[];
  isOverlapped: boolean;
  isPending: boolean;
  onUseExisting: (customerId: number) => void;
  onCreateNew: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      size="notice"
      isOpen
      title={
        items.length > 0 ? "같은 이름과 연락처의 고객이 있습니다" : "다른 담당자의 기록과 겹칩니다"
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={isPending}>
            돌아가기
          </Button>
          <Button isLoading={isPending} onClick={onCreateNew}>
            새 고객으로 등록
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {isOverlapped ? <p>{OVERLAP_NOTICE}</p> : null}
        {items.length > 0 ? (
          <p>자동으로 합치지 않습니다. 기존 고객을 쓰거나 별도 고객으로 새로 등록해 주세요.</p>
        ) : null}
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li
              key={item.customerId}
              className="flex flex-wrap items-center justify-between gap-3 rounded-card-flat border border-line p-3"
            >
              <span className="flex flex-wrap items-center gap-2">
                <strong>{item.name}</strong>
                <span>{item.phone ?? "-"}</span>
                <DuplicateBadges item={item} />
              </span>
              <Button variant="outlined" size="sm" onClick={() => onUseExisting(item.customerId)}>
                기존 고객 사용
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}

type FormProps =
  | { mode: "create" }
  | {
      mode: "edit";
      detail: CustomerDetail;
      onReload: () => void;
    };

export function CustomerForm(props: FormProps) {
  const { context, role, isReadOnly } = useOfficeAccess();
  return <CustomerFormFields key={`${context.officeId}:${role}:${isReadOnly}`} {...props} />;
}

function CustomerFormFields(props: FormProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const { isNarrowed } = useRecordScope();
  const detail = props.mode === "edit" ? props.detail : null;
  const isEdit = detail !== null;
  const live = useCustomerDetail(detail?.customerId ?? 0);
  const current = live.data ?? detail;

  const [values, setValues] = useState<CustomerFormValues>(() =>
    detail ? formFromDetail(detail) : EMPTY_CUSTOMER_FORM,
  );
  const { isDirty, markSaved } = useUnsavedChangesGuard(values);
  const [errors, setErrors] = useState<CustomerFormErrors>({});
  const [formError, setFormError] = useState<string>();
  const [isConflict, setIsConflict] = useState(false);
  const permission = useRecordPermission(
    "CUSTOMER",
    detail?.customerId ?? null,
    detail?.managingMembershipId,
  );
  const [duplicates, setDuplicates] = useState<{
    items: DuplicateItem[];
    isOverlapped: boolean;
    values: CustomerFormValues;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submission = useRef<AbortController | null>(null);
  const sessionChanged = useRef(false);
  const [isSessionChanging, setIsSessionChanging] = useState(false);
  const members = useAssignableMembers();
  const duplicateHint = useDuplicateCustomerHint(
    values,
    !isEdit && !isReadOnly && !isSubmitting && duplicates === null && !isSessionChanging,
  );

  useLayoutEffect(() => {
    const unsubscribe = subscribeSessionChanges(({ scope }) => {
      if (scope === "member") {
        sessionChanged.current = true;
        submission.current?.abort();
        setIsSessionChanging(true);
      }
    });
    return () => {
      unsubscribe();
      submission.current?.abort();
    };
  }, []);

  function setField<K extends CustomerFormField>(key: K, value: CustomerFormValues[K]) {
    setValues((existing) => ({ ...existing, [key]: value }));
    setErrors((existing) => ({ ...existing, [key]: undefined }));
  }

  const createKeys = useIdempotencyKeyHolder();
  const saveMutation = useMutation({
    gcTime: 0,
    mutationFn: async ({
      submittedValues,
      signal,
    }: {
      submittedValues: CustomerFormValues;
      signal: AbortSignal;
    }) => {
      signal.throwIfAborted();
      if (detail) {
        await updateCustomer(
          detail.customerId,
          toUpdateRequest(submittedValues),
          current?.version ?? detail.version,
          signal,
        );
        return detail.customerId;
      }
      const request = toCreateRequest(submittedValues);
      const created = await createCustomer(request, createKeys.keyFor(request), signal);
      createKeys.discard();
      return created.customerId;
    },
    onSuccess: async (customerId, { signal, submittedValues }) => {
      if (signal.aborted) return;
      // 저장한 값이 새 기준이다. 목록을 갱신하고 이동하는 사이 새로고침해도 저장된 내용에 경고하지 않는다.
      markSaved(submittedValues);
      await queryClient.invalidateQueries({ queryKey: customerKeys.all });
      if (!signal.aborted) router.push(`/customers/${customerId}`);
    },
    onError: async (caught, { signal }) => {
      if (signal.aborted) return;
      if (isApiCode(caught, "VERSION_CONFLICT")) {
        setIsConflict(true);
        await queryClient.invalidateQueries({ queryKey: customerKeys.all });
      }
      const mapped = fieldErrorMap(caught);
      if (Object.keys(mapped).length > 0) {
        setErrors((existing) => ({ ...existing, ...mapped }));
      }
      setFormError(
        (isEdit ? describeScopeDenied(caught, isNarrowed) : undefined) ??
          describeCustomerError(caught, "고객을 저장하지 못했습니다. 다시 시도해 주세요."),
      );
    },
  });

  async function submit(confirmedValues?: CustomerFormValues) {
    if (
      isReadOnly ||
      submission.current ||
      sessionChanged.current ||
      (duplicates && !confirmedValues)
    ) {
      return;
    }

    const submittedValues = confirmedValues ?? values;
    setFormError(undefined);
    setIsConflict(false);
    const nextErrors = validateCustomerForm(submittedValues, {
      isCreate: !isEdit,
      original: current,
    });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    const controller = new AbortController();
    submission.current = controller;
    setIsSubmitting(true);
    let saved = false;
    try {
      const phone = normalizeContactNumber(submittedValues.phone);
      const name = submittedValues.name.trim();
      if (!isEdit && !confirmedValues && name !== "" && phone !== null) {
        try {
          // 같은 이름·연락처를 입력 중에 방금 확인했다면 그 결과를 쓰고, 아니면 지금 확인한다.
          const result = await duplicateHint.lookupForSubmit(name, phone, controller.signal);
          if (controller.signal.aborted) return;
          const isOverlapped = result.otherManagerOverlap === true;
          if (result.items.length > 0 || isOverlapped) {
            setDuplicates({ items: result.items, isOverlapped, values: submittedValues });
            return;
          }
        } catch (caught) {
          if (!controller.signal.aborted) {
            setFormError(describeCustomerError(caught, "같은 고객이 있는지 확인하지 못했습니다."));
          }
          return;
        }
      }
      setDuplicates(null);
      saved = await saveMutation.mutateAsync({ submittedValues, signal: controller.signal }).then(
        () => true,
        () => false,
      );
    } finally {
      if (!saved) {
        submission.current = null;
        if (!sessionChanged.current && !controller.signal.aborted) setIsSubmitting(false);
      }
    }
  }

  if (isSessionChanging)
    return <PageSkeleton label="변경된 세션의 접근 권한을 확인하는 중입니다." />;

  const nameLabel = values.isCorporation ? "법인명" : "이름";

  return (
    <OfficeFieldScope>
      <form
        noValidate
        className="flex max-w-[1065px] flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <PageHeader title={isEdit ? "고객 수정" : "고객 등록"} />
        {isReadOnly ? (
          <FormNotice>
            지금은 읽기만 가능합니다. 저장하려면 사무소의 구독·결제 상태를 확인해 주세요.
          </FormNotice>
        ) : null}
        {isEdit || isReadOnly ? null : <CustomerConsentNotice isDirty={isDirty} />}
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        {isConflict && props.mode === "edit" ? (
          <div>
            <Button variant="outlined" size="sm" onClick={props.onReload}>
              최신 내용 불러오기
            </Button>
          </div>
        ) : null}
        <fieldset className="contents" disabled={isSubmitting || duplicates !== null}>
          <div className="flex max-w-[762px] flex-col gap-2 rounded-card-flat bg-surface px-6 py-5">
            <p className="text-body font-semibold text-ink">고객 정보 입력 안내</p>
            <p className="text-caption text-ink-2">
              주민등록번호와 전체 금융계좌번호는 입력할 수 없습니다. 입력하면 저장되지 않습니다.
            </p>
          </div>

          <div className={FORM_GRID_CLASS}>
            <RadioGroup
              variant="segmented"
              legend="고객 구분"
              name="customer-kind"
              value={values.isCorporation ? "corporation" : "individual"}
              options={[
                { value: "individual", label: "개인" },
                { value: "corporation", label: "법인" },
              ]}
              onValueChange={(value) => setField("isCorporation", value === "corporation")}
            />
            <MemberSelectField
              label="담당자"
              required
              value={values.managingMembershipId}
              placeholder="담당자를 선택해 주세요."
              options={(members.data ?? []).map((item) => ({
                value: String(item.membershipId),
                label: item.displayName,
              }))}
              onValueChange={(value) => setField("managingMembershipId", value)}
              error={errors.managingMembershipId}
              disabled={!permission.canManage}
            />
            <TextField
              label={nameLabel}
              placeholder="고객의 이름을 입력해 주세요."
              required
              value={values.name}
              maxLength={100}
              onValueChange={(value) => setField("name", value)}
              error={errors.name}
            />
            <TextField
              label="연락처"
              placeholder="고객의 연락처를 입력해 주세요."
              kind="tel"
              allowInternational
              value={values.phone}
              onValueChange={(value) => setField("phone", value)}
              error={errors.phone}
            />
            <DuplicateHint items={duplicateHint.items} isOverlapped={duplicateHint.isOverlapped} />
            <TextField
              label="이메일 주소"
              placeholder="고객의 이메일 주소를 입력해 주세요."
              value={values.email}
              onValueChange={(value) => setField("email", value)}
              error={errors.email}
            />
            <TextField
              label="보조 연락처"
              placeholder="보조 연락처를 입력해 주세요."
              kind="tel"
              allowInternational
              value={values.secondaryPhone}
              hint="대리 연락자를 쓰는 경우 번호를 넣고 업무 메모에 대리인 정보를 적어 주세요."
              onValueChange={(value) => setField("secondaryPhone", value)}
              error={errors.secondaryPhone}
            />
            <div className="lg:col-span-2">
              <TextAreaField
                label="업무 메모"
                placeholder="업무에 필요한 내용을 적어 주세요."
                hint={CUSTOMER_COLLECTION_COPY.memoGuide}
                value={values.memo}
                onValueChange={(value) => setField("memo", value)}
                error={errors.memo}
              />
            </div>
          </div>

          <Section title="개인정보 수집 안내">
            <p className="text-caption text-ink-2">
              고객 정보를 왜 모으는지, 어떤 근거로 처리하는지, 언제까지 보관하는지 기록합니다.
            </p>
            <div className={FORM_GRID_CLASS}>
              <TextField
                label="수집 경로"
                required
                value={values.dataSource}
                hint={CUSTOMER_COLLECTION_COPY.sourceHint}
                onValueChange={(value) => setField("dataSource", value)}
                error={errors.dataSource}
              />
              <TextField
                label="수집 목적"
                required
                value={values.dataPurpose}
                onValueChange={(value) => setField("dataPurpose", value)}
                error={errors.dataPurpose}
              />
              <div className="flex flex-col gap-3">
                <SelectField
                  label="처리 근거"
                  required={!isEdit}
                  value={values.processingBasis}
                  placeholder="처리 근거를 선택해 주세요."
                  options={PROCESSING_BASES.map((value) => ({
                    value,
                    label: PROCESSING_BASIS_LABEL[value] ?? value,
                  }))}
                  onValueChange={(value) => setField("processingBasis", value)}
                  error={errors.processingBasis}
                />
                <p className="text-caption text-ink-2">{CUSTOMER_COLLECTION_COPY.basisHint}</p>
              </div>
              <div className="flex flex-col gap-3">
                <DateTimeField
                  label="보유 기한"
                  kind="date"
                  required
                  value={values.retentionUntil}
                  onValueChange={(value) => setField("retentionUntil", value)}
                  error={errors.retentionUntil}
                />
                <p className="text-caption text-ink-2">{CUSTOMER_COLLECTION_COPY.retentionHint}</p>
              </div>
            </div>
          </Section>

          {isEdit ? null : (
            <p className="text-caption text-ink-2">
              {CUSTOMER_COLLECTION_COPY.subjectNoticeResponsibility}
            </p>
          )}

          <div className="flex flex-wrap gap-4">
            <Link
              href={detail ? `/customers/${detail.customerId}` : "/customers"}
              className="inline-flex h-12 min-w-[120px] items-center justify-center rounded-control bg-primary-soft px-10 text-body font-medium text-ink-2 hover:bg-primary-line"
            >
              취소
            </Link>
            <Button type="submit" isLoading={isSubmitting} disabled={isReadOnly}>
              {isEdit ? "저장" : "등록"}
            </Button>
          </div>
        </fieldset>

        {duplicates ? (
          <DuplicateDialog
            items={duplicates.items}
            isOverlapped={duplicates.isOverlapped}
            isPending={isSubmitting}
            onUseExisting={(customerId) => router.push(`/customers/${customerId}`)}
            onCreateNew={() => {
              void submit(duplicates.values);
            }}
            onClose={() => setDuplicates(null)}
          />
        ) : null}
      </form>
    </OfficeFieldScope>
  );
}

export function CustomerCreateScreen() {
  return <CustomerForm mode="create" />;
}

export function CustomerEditScreen({ customerId }: { customerId: number }) {
  const query = useCustomerDetail(customerId);
  const permission = useRecordPermission(
    "CUSTOMER",
    query.data ? customerId : null,
    query.data?.managingMembershipId,
  );
  const [resetKey, setResetKey] = useState(0);
  const queryClient = useQueryClient();
  return (
    <QueryGate query={query} loadingLabel="고객 정보를 불러오는 중입니다.">
      {(detail) =>
        detail.status === "MERGED" ? (
          <FormAlert>
            병합된 고객은 수정할 수 없습니다.{" "}
            {detail.mergedIntoCustomerId ? (
              <Link
                href={`/customers/${detail.mergedIntoCustomerId}`}
                className="underline clickable-link"
              >
                남은 고객으로 이동
              </Link>
            ) : null}
          </FormAlert>
        ) : detail.deletedAt ? (
          <FormAlert>
            보관된 고객은 수정할 수 없습니다. 고객 상세에서 복원한 뒤 수정해 주세요.{" "}
            <Link href={`/customers/${customerId}`} className="underline clickable-link">
              상세로 돌아가기
            </Link>
          </FormAlert>
        ) : (
          <RecordEditGate permission={permission} backHref={`/customers/${customerId}`}>
            <CustomerForm
              key={`${customerId}-${resetKey}`}
              mode="edit"
              detail={detail}
              onReload={() => {
                void queryClient.invalidateQueries({ queryKey: customerKeys.detail(customerId) });
                setResetKey((value) => value + 1);
              }}
            />
          </RecordEditGate>
        )
      }
    </QueryGate>
  );
}
