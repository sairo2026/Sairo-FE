"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { customerKeys } from "@/features/customer/hooks/customer-queries";
import { PROCESSING_BASIS_LABEL } from "@/features/customer/model/labels";
import { CUSTOMER_COLLECTION_COPY } from "@/features/customer/model/legal-copy";
import { describeCustomerError } from "@/features/customer/model/messages";
import { propertyKeys } from "@/features/property/hooks/property-queries";
import { describePropertyError } from "@/features/property/model/messages";
import { ApiError } from "@/shared/api/client";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { LAUNCH_NOTICE } from "@/shared/components/feedback/launch-availability";
import { Button } from "@/shared/components/ui/button";
import { OfficeFieldScope } from "@/shared/components/ui/field-label";
import { Modal } from "@/shared/components/ui/modal";
import { RadioGroup, SelectField } from "@/shared/components/ui/select-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { TextField } from "@/shared/components/ui/text-field";
import { useUnsavedChangesGuard } from "@/shared/hooks/use-unsaved-changes-guard";
import { fieldErrorMap, isApiCode } from "@/shared/lib/api-messages";
import {
  blockHeldKeyRepeat,
  isWriteOutcomeUnknown,
  withWriteReference,
} from "@/shared/lib/write-outcome";
import { subscribeSessionChanges } from "@/shared/session/session-broadcast";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { createQuickCustomer, createQuickProperty } from "../api/quick-records.api";
import type { CustomerDefaults, QuickCustomerRequest, QuickPropertyRequest } from "../api/wire";
import {
  quickRecordKeys,
  useCustomerDefaults,
  useQuickCategories,
} from "../hooks/quick-record-queries";
import {
  EMPTY_QUICK_FORM,
  clearQuickTarget,
  hasCustomerDefaults,
  hasQuickInput,
  toQuickCustomer,
  toQuickProperty,
  validateQuickForm,
} from "../model/form";
import type { QuickFormErrors, QuickFormValues, QuickTarget } from "../model/form";
import { QUICK_RECORDS_PATH } from "../model/labels";
import { CustomerDefaultsForm } from "./customer-defaults-form";
import { QuickSaveResult } from "./quick-save-result";
import type { QuickSaved } from "./quick-save-result";

type Submission =
  | { target: "customer"; body: QuickCustomerRequest }
  | { target: "property"; body: QuickPropertyRequest };

const COLLECTION_FIELDS = ["dataSource", "processingBasis", "dataPurpose", "retentionUntil"];

/** 저장한 대상 말고 다른 대상에 적던 내용이 남았을 때의 안내 */
const LEFTOVER_NOTICE: Record<QuickTarget, string> = {
  customer:
    "적던 고객 정보는 지우지 않았습니다. '하나 더 저장'을 누르고 저장할 대상을 고객으로 바꾸면 이어서 적을 수 있습니다.",
  property:
    "적던 매물 정보는 지우지 않았습니다. '하나 더 저장'을 누르고 저장할 대상을 매물로 바꾸면 이어서 적을 수 있습니다.",
};

const SERVER_FIELD: Record<QuickTarget, Record<string, keyof QuickFormValues>> = {
  customer: { name: "customerName", phone: "customerPhone", memo: "customerMemo" },
  property: { name: "propertyName", categoryId: "propertyCategoryId", memo: "propertyMemo" },
};

/** 서버가 수집 안내값이 없어 거절했는지. 화면을 연 뒤 상황이 달라졌거나 기본값을 확인하지 못했을 때 온다. */
function isDefaultsMissing(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 400 &&
    (error.fieldErrors ?? []).some((item) => COLLECTION_FIELDS.includes(item.field))
  );
}

function describeRejection(target: QuickTarget, error: unknown): string {
  if (target === "property") {
    return describePropertyError(error, "매물을 저장하지 못했습니다. 입력을 확인해 주세요.");
  }
  if (isApiCode(error, "FEATURE_NOT_OPEN")) return LAUNCH_NOTICE.customerIntake;
  return describeCustomerError(error, "고객을 저장하지 못했습니다. 입력을 확인해 주세요.");
}

/**
 * 전화 중 빠른 저장. 창을 닫아도 입력과 결과를 모르는 저장은 이 화면에 있는 동안 남는다.
 * 결과를 모르는 저장은 내용을 잠그고 같은 멱등 키로만 다시 보내 두 번 저장되지 않게 한다.
 */
export function QuickSaveDialog({
  isOpen,
  isOwner,
  allowsUnclassified,
  onClose,
}: {
  isOpen: boolean;
  isOwner: boolean;
  /** 거짓이면 서버가 분류 없는 매물 저장을 아직 열지 않아 카테고리를 꼭 골라야 한다. */
  allowsUnclassified: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const customerKeysHolder = useIdempotencyKeyHolder();
  const propertyKeysHolder = useIdempotencyKeyHolder();
  const [target, setTarget] = useState<QuickTarget>("customer");
  const [values, setValues] = useState<QuickFormValues>(EMPTY_QUICK_FORM);
  const [errors, setErrors] = useState<QuickFormErrors>({});
  const [formError, setFormError] = useState<string>();
  const [unresolved, setUnresolved] = useState<Submission | null>(null);
  const [saved, setSaved] = useState<QuickSaved | null>(null);
  const [isEditingDefaults, setIsEditingDefaults] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submission = useRef<AbortController | null>(null);
  const firstFieldId = useId();
  const categories = useQuickCategories(isOpen && target === "property");
  const defaults = useCustomerDefaults(isOpen && target === "customer");
  // 고객은 유효한 기본값을 방금 확인했을 때만 저장한다. 이미 보낸 저장의 결과 확인과 매물 저장은 막지 않는다.
  const defaultsState =
    target !== "customer" || unresolved !== null
      ? "ready"
      : defaults.isFetching
        ? "checking"
        : defaults.isError || defaults.data === undefined
          ? "failed"
          : hasCustomerDefaults(defaults.data)
            ? "ready"
            : "missing";
  const isBlocked = defaultsState !== "ready";
  useUnsavedChangesGuard(values, isOpen);

  /** 끝난 대상의 입력만 비운다. 다른 대상에 적던 내용은 사용자가 이어서 저장할 수 있게 남긴다. */
  function clear(finished: QuickTarget) {
    setValues((existing) => clearQuickTarget(existing, finished));
    setErrors({});
    setFormError(undefined);
    setUnresolved(null);
  }

  // 다른 탭에서 로그인·로그아웃하면 이전 계정으로 적던 내용과 응답을 이 화면에 남기지 않는다.
  const leaveSession = useRef(() => {});
  useLayoutEffect(() => {
    leaveSession.current = () => {
      submission.current?.abort();
      setValues(EMPTY_QUICK_FORM);
      setErrors({});
      setFormError(undefined);
      setUnresolved(null);
      setSaved(null);
      setIsEditingDefaults(false);
      onClose();
    };
  });
  useLayoutEffect(() => {
    const unsubscribe = subscribeSessionChanges(({ scope }) => {
      if (scope === "member") leaveSession.current();
    });
    return () => {
      unsubscribe();
      submission.current?.abort();
    };
  }, []);

  // 전화를 받으며 바로 적을 수 있게 첫 칸으로 간다. 창이 포커스를 가져간 다음에 실행된다.
  const showsForm = isOpen && saved === null && !isEditingDefaults;
  useEffect(() => {
    if (showsForm) document.getElementById(firstFieldId)?.focus();
  }, [showsForm, firstFieldId]);

  function close() {
    if (submission.current) return;
    setSaved(null);
    setIsEditingDefaults(false);
    onClose();
  }

  function setField(key: keyof QuickFormValues, value: string) {
    setValues((existing) => ({ ...existing, [key]: value }));
    setErrors((existing) => ({ ...existing, [key]: undefined }));
  }

  async function send(request: Submission) {
    if (submission.current) return;
    const controller = new AbortController();
    submission.current = controller;
    setIsSubmitting(true);
    setFormError(undefined);
    const epoch = readTabPrincipalEpoch("member");
    const isCurrent = () => !controller.signal.aborted && readTabPrincipalEpoch("member") === epoch;
    try {
      let result: QuickSaved;
      if (request.target === "customer") {
        const key = customerKeysHolder.keyFor(request.body);
        const record = await createQuickCustomer(request.body, key, controller.signal);
        customerKeysHolder.discard();
        result = { target: "customer", record };
      } else {
        const key = propertyKeysHolder.keyFor(request.body);
        const record = await createQuickProperty(request.body, key, controller.signal);
        propertyKeysHolder.discard();
        result = { target: "property", record };
      }
      if (!isCurrent()) return;
      clear(result.target);
      setSaved(result);
      void queryClient.invalidateQueries({ queryKey: quickRecordKeys.pendingLists });
      void queryClient.invalidateQueries({
        queryKey: result.target === "customer" ? customerKeys.all : propertyKeys.all,
      });
    } catch (error) {
      if (!isCurrent()) return;
      // 앞선 요청의 결과를 모르는 동안에는 400만 '저장되지 않았다'는 확인이 된다. 요청 제한이나 권한 거절은 앞선 저장 여부를 알려 주지 않는다.
      const stillUnknown =
        isWriteOutcomeUnknown(error) ||
        (unresolved !== null && !(error instanceof ApiError && error.status === 400));
      if (stillUnknown) {
        setUnresolved(request);
        setFormError(
          isWriteOutcomeUnknown(error)
            ? withWriteReference("저장되었는지 아직 확인하지 못했습니다.", error)
            : describeRejection(request.target, error),
        );
        return;
      }
      setUnresolved(null);
      if (request.target === "customer" && isDefaultsMissing(error)) {
        setFormError("고객 수집 안내 기본값이 정해지지 않아 저장하지 않았습니다.");
        void defaults.refetch();
        return;
      }
      const names = SERVER_FIELD[request.target];
      const mapped: QuickFormErrors = {};
      for (const [field, message] of Object.entries(fieldErrorMap(error))) {
        const name = names[field];
        if (name) mapped[name] = message;
      }
      setErrors(mapped);
      setFormError(describeRejection(request.target, error));
    } finally {
      submission.current = null;
      setIsSubmitting(false);
    }
  }

  function submit() {
    if (submission.current || isBlocked) return;
    if (unresolved) {
      void send(unresolved);
      return;
    }
    const nextErrors = validateQuickForm(target, values, !allowsUnclassified);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    void send(
      target === "customer"
        ? { target, body: toQuickCustomer(values) }
        : { target, body: toQuickProperty(values) },
    );
  }

  // 창의 내용이 바뀔 때 key도 바꿔, 사라진 버튼 대신 새 내용의 창이 포커스를 받게 한다.
  if (isEditingDefaults) {
    return (
      <Modal
        key="defaults"
        size="form"
        isOpen={isOpen}
        title="고객 수집 안내 기본값"
        onClose={close}
      >
        <OfficeFieldScope>
          <CustomerDefaultsForm
            defaults={defaults.data}
            onSaved={() => {
              setIsEditingDefaults(false);
              setFormError(undefined);
            }}
            onCancel={() => setIsEditingDefaults(false)}
          />
        </OfficeFieldScope>
      </Modal>
    );
  }

  if (saved) {
    const other: QuickTarget = saved.target === "customer" ? "property" : "customer";
    return (
      <Modal
        key="saved"
        size="form"
        isOpen={isOpen}
        title="저장했습니다"
        onClose={close}
        compactTitleGap
        footer={
          <>
            <Button variant="cancel" onClick={() => setSaved(null)}>
              하나 더 저장
            </Button>
            <Button onClick={close}>닫기</Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          <QuickSaveResult saved={saved} onNavigate={close} />
          {hasQuickInput(values, other) ? <FormNotice>{LEFTOVER_NOTICE[other]}</FormNotice> : null}
        </div>
      </Modal>
    );
  }

  const isLocked = isSubmitting || unresolved !== null;
  return (
    <Modal key="form" size="form" isOpen={isOpen} title="빠른 저장" onClose={close} compactTitleGap>
      <OfficeFieldScope>
        <form
          noValidate
          className="flex flex-col gap-5 pb-2"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <fieldset className="flex min-w-0 flex-col gap-5" disabled={isLocked}>
            <RadioGroup
              variant="segmented"
              legend="저장할 대상"
              name="quick-save-target"
              value={target}
              options={[
                { value: "customer", label: "고객" },
                { value: "property", label: "매물" },
              ]}
              onValueChange={(value) => {
                setTarget(value === "property" ? "property" : "customer");
                setErrors({});
                setFormError(undefined);
              }}
            />
            {target === "customer" ? (
              <>
                <TextField
                  id={firstFieldId}
                  label="이름"
                  hint="이름과 연락처 중 하나만 적어도 저장할 수 있습니다."
                  autoComplete="off"
                  value={values.customerName}
                  onValueChange={(value) => setField("customerName", value)}
                  error={errors.customerName}
                />
                <TextField
                  label="연락처"
                  kind="tel"
                  allowInternational
                  autoComplete="off"
                  value={values.customerPhone}
                  onValueChange={(value) => setField("customerPhone", value)}
                  error={errors.customerPhone}
                />
                <TextAreaField
                  label="업무 메모"
                  rows={2}
                  hint={CUSTOMER_COLLECTION_COPY.memoGuide}
                  value={values.customerMemo}
                  onValueChange={(value) => setField("customerMemo", value)}
                  error={errors.customerMemo}
                />
              </>
            ) : (
              <>
                <TextField
                  id={firstFieldId}
                  label="매물명"
                  required
                  hint="임시저장 상태로 저장합니다. 주소는 나중에 입력할 수 있습니다."
                  autoComplete="off"
                  value={values.propertyName}
                  onValueChange={(value) => setField("propertyName", value)}
                  error={errors.propertyName}
                />
                <SelectField
                  label="카테고리"
                  layout="block"
                  required={!allowsUnclassified}
                  value={values.propertyCategoryId}
                  placeholder={allowsUnclassified ? undefined : "카테고리를 선택해 주세요."}
                  options={[
                    ...(allowsUnclassified ? [{ value: "", label: "나중에 고르기" }] : []),
                    ...(categories.data?.items ?? [])
                      .filter((item) => item.active)
                      .map((item) => ({ value: String(item.categoryId), label: item.name })),
                  ]}
                  onValueChange={(value) => setField("propertyCategoryId", value)}
                  error={errors.propertyCategoryId}
                />
                {categories.isError ? (
                  <p role="status" className="text-caption text-ink-2">
                    카테고리 목록을 불러오지 못했습니다.{" "}
                    <button
                      type="button"
                      className="font-semibold text-primary underline clickable-link"
                      onClick={() => void categories.refetch()}
                    >
                      다시 불러오기
                    </button>
                  </p>
                ) : null}
                <TextAreaField
                  label="업무 메모"
                  rows={2}
                  value={values.propertyMemo}
                  onValueChange={(value) => setField("propertyMemo", value)}
                  error={errors.propertyMemo}
                />
              </>
            )}
          </fieldset>
          {target === "customer" &&
          defaultsState !== "failed" &&
          hasCustomerDefaults(defaults.data) ? (
            <DefaultsSummary defaults={defaults.data} />
          ) : null}
          {defaultsState === "checking" ? (
            <p role="status" className="text-caption text-ink-2">
              수집 안내 기본값을 확인하는 중입니다.
            </p>
          ) : null}
          {defaultsState === "failed" ? (
            <div className="flex flex-col items-start gap-3 rounded-card-flat bg-surface px-5 py-4 text-caption text-ink">
              <p role="alert">
                고객 수집 안내 기본값을 불러오지 못해 지금은 고객을 저장할 수 없습니다. 적은 내용은
                그대로 있습니다.
              </p>
              <Button
                size="sm"
                variant="outlined"
                onClick={() => {
                  // 누른 버튼이 사라지므로 이어서 적을 수 있게 첫 칸으로 간다.
                  document.getElementById(firstFieldId)?.focus();
                  void defaults.refetch();
                }}
              >
                다시 불러오기
              </Button>
            </div>
          ) : null}
          {defaultsState === "missing" ? (
            <DefaultsMissing isOwner={isOwner} onSet={() => setIsEditingDefaults(true)} />
          ) : null}
          {formError ? <FormAlert>{formError}</FormAlert> : null}
          {unresolved ? (
            <FormNotice>
              {
                "'저장 결과 확인'을 누르면 같은 내용으로 다시 확인하며 두 번 저장되지 않습니다. 이 화면을 떠났다면 정리할 기록에서 저장되었는지 먼저 확인해 주세요."
              }
            </FormNotice>
          ) : null}
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button variant="cancel" disabled={isSubmitting} onClick={close}>
              닫기
            </Button>
            {unresolved ? (
              <Button
                variant="neutral"
                disabled={isSubmitting}
                onClick={() => clear(unresolved.target)}
              >
                새로 입력
              </Button>
            ) : null}
            <Button
              type="submit"
              isLoading={isSubmitting}
              disabled={isBlocked}
              onKeyDown={blockHeldKeyRepeat}
            >
              {unresolved ? "저장 결과 확인" : "저장"}
            </Button>
          </div>
          <Link
            href={QUICK_RECORDS_PATH}
            onClick={close}
            className="mx-auto inline-flex min-h-8 items-center text-caption font-semibold text-primary clickable-link"
          >
            정리할 기록 보기
          </Link>
        </form>
      </OfficeFieldScope>
    </Modal>
  );
}

function DefaultsSummary({ defaults }: { defaults: CustomerDefaults }) {
  const basis = defaults.processingBasis ?? "";
  return (
    <div className="flex flex-col gap-2 rounded-card-flat bg-surface px-5 py-4 text-caption text-ink-2">
      <p className="break-words">
        수집 경로 {defaults.dataSource} · 수집 목적 {defaults.dataPurpose} · 처리 근거{" "}
        {PROCESSING_BASIS_LABEL[basis] ?? "확인 필요"} · 보유 기한 {defaults.retentionMonths}개월
      </p>
      <p>{CUSTOMER_COLLECTION_COPY.subjectNoticeResponsibility}</p>
    </div>
  );
}

/** 기본값이 없으면 저장할 수 없다. 대표는 바로 정하고, 직원은 대표에게 요청하거나 고객 등록 화면을 쓴다. */
function DefaultsMissing({ isOwner, onSet }: { isOwner: boolean; onSet: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-card-flat bg-surface px-5 py-4 text-caption text-ink">
      <p role="status">
        {isOwner
          ? "고객을 빠르게 저장하려면 수집 안내 기본값을 먼저 정해야 합니다. 한 번만 정하면 됩니다."
          : "사무소에 고객 수집 안내 기본값이 없어 빠른 저장을 쓸 수 없습니다. 대표에게 설정을 요청해 주세요. 급하면 고객 등록 화면에서 저장할 수 있습니다."}
      </p>
      {isOwner ? (
        <Button size="sm" variant="outlined" onClick={onSet}>
          기본값 정하기
        </Button>
      ) : (
        <Link href="/customers/new" className="font-semibold text-primary underline clickable-link">
          고객 등록 화면 열기
        </Link>
      )}
    </div>
  );
}
