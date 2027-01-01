"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PropertyCombobox, propertyChoice } from "@/features/property/components/property-combobox";
import { ApiError } from "@/shared/api/client";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import type { EntityChoice } from "@/shared/components/ui/entity-combobox";
import { Modal } from "@/shared/components/ui/modal";
import { SelectField } from "@/shared/components/ui/select-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { TextField } from "@/shared/components/ui/text-field";
import {
  blockHeldKeyRepeat,
  isWriteOutcomeUnknown,
  withWriteReference,
} from "@/shared/lib/write-outcome";
import { useWorkFeature } from "@/shared/session/work-features";
import { createInquiry, findInquiry, updateInquiry } from "../api/inquiry.api";
import type { Inquiry, InquiryCreateRequest, InquiryUpdateRequest } from "../api/inquiry.api";
import type { CustomerDetail } from "../api/wire";
import { activityKeys } from "../hooks/customer-activity-queries";
import { useMemberWrite } from "../hooks/use-member-write";
import {
  INQUIRY_ROLES,
  INQUIRY_ROLE_LABEL,
  INQUIRY_STATUSES,
  INQUIRY_STATUS_LABEL,
  VISIT_METHODS,
  hasInquiryValues,
  inquiryFormValues,
  toInquiryCreate,
  toInquiryUpdate,
  validateInquiry,
  visitMethodLabel,
} from "../model/inquiry";
import type { InquiryFormErrors, InquiryFormValues } from "../model/inquiry";
import { DEAL_TYPE_LABEL } from "../model/labels";
import { describeCustomerError, fieldErrorMap, isApiCode } from "../model/messages";

const NOT_CONFIRMED = "저장되었는지 아직 확인하지 못했습니다.";
const LIMIT_REACHED =
  "한 고객에게 등록할 수 있는 문의는 100건까지라 저장되지 않았습니다. 기존 문의에서 ‘상태 바꾸기’로 내용을 고쳐 이어서 써 주세요.";
const SAVE_FAILED = "문의를 저장하지 못했습니다. 입력을 확인해 주세요.";

type Unresolved =
  | { kind: "create"; body: InquiryCreateRequest }
  | { kind: "update"; body: InquiryUpdateRequest; base: Inquiry };

function currentProperty(inquiry: Inquiry | null): EntityChoice | null {
  return inquiry?.propertyId
    ? { id: String(inquiry.propertyId), label: inquiry.propertyName ?? "연결한 매물" }
    : null;
}

/**
 * 문의 추가와 상태 변경. 결과를 모르는 추가는 같은 멱등 키로만 다시 보내고,
 * 결과를 모르는 수정은 문의를 새로 읽어 보낸 값이 들어갔는지 확인한다.
 */
export function InquiryDialog({
  customer,
  inquiry,
  onClose,
  onSaved,
}: {
  customer: CustomerDetail;
  inquiry: Inquiry | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const keys = useIdempotencyKeyHolder();
  const [base, setBase] = useState(inquiry);
  const [values, setValues] = useState<InquiryFormValues>(() => inquiryFormValues(inquiry));
  const [property, setProperty] = useState(() => currentProperty(inquiry));
  const [errors, setErrors] = useState<InquiryFormErrors>({});
  const [formError, setFormError] = useState<string>();
  const [unresolved, setUnresolved] = useState<Unresolved | null>(null);
  const [isConflict, setIsConflict] = useState(false);
  const hasVisitMethod = useWorkFeature("contactDetails").status === "on";
  const write = useMemberWrite(onClose);
  const { customerId } = customer;

  function set(key: keyof InquiryFormValues, value: string) {
    setValues((existing) => ({ ...existing, [key]: value }));
    setErrors((existing) => ({ ...existing, [key]: undefined }));
  }

  async function finish(message: string) {
    onSaved(message);
    await queryClient.invalidateQueries({ queryKey: activityKeys.inquiries(customerId) });
  }

  function reject(error: unknown) {
    const mapped = fieldErrorMap(error);
    setErrors({ title: mapped.title, statusNote: mapped.statusNote });
    const isLimitReached =
      error instanceof ApiError &&
      error.fieldErrors?.some(
        ({ field, code }) => field === "inquiries" && code === "OUT_OF_RANGE",
      );
    setFormError(isLimitReached ? LIMIT_REACHED : describeCustomerError(error, SAVE_FAILED));
  }

  async function create(body: InquiryCreateRequest) {
    const wasUnresolved = unresolved !== null;
    const key = keys.keyFor(body);
    const result = await write.run((signal) => createInquiry(customerId, body, key, signal));
    if (result.status === "done") {
      keys.discard();
      await finish("문의를 추가했습니다.");
    } else if (result.status === "failed") {
      const { error } = result;
      // 앞선 요청의 결과를 모르는 동안에는 400만 저장되지 않았다는 확인이 된다.
      const isUnknown =
        isWriteOutcomeUnknown(error) ||
        (wasUnresolved && !(error instanceof ApiError && error.status === 400));
      setUnresolved(isUnknown ? { kind: "create", body } : null);
      if (isWriteOutcomeUnknown(error)) setFormError(withWriteReference(NOT_CONFIRMED, error));
      else reject(error);
    }
  }

  async function update(target: Inquiry, body: InquiryUpdateRequest) {
    const result = await write.run((signal) =>
      updateInquiry(customerId, target.inquiryId, body, target.version, signal),
    );
    if (result.status === "done") {
      await finish("문의를 바꿨습니다.");
    } else if (result.status === "failed") {
      if (isWriteOutcomeUnknown(result.error)) {
        setUnresolved({ kind: "update", body, base: target });
        setFormError(withWriteReference(NOT_CONFIRMED, result.error));
        return;
      }
      setIsConflict(isApiCode(result.error, "VERSION_CONFLICT"));
      reject(result.error);
    }
  }

  /** 지금 서버에 있는 이 문의. 읽지 못했거나 목록에 없으면 안내만 하고 null을 돌려준다. */
  async function readLatest(inquiryId: number): Promise<Inquiry | null> {
    const result = await write.run((signal) => findInquiry(customerId, inquiryId, signal));
    if (result.status === "ignored") return null;
    if (result.status === "failed") {
      setFormError(
        describeCustomerError(result.error, "최신 내용을 확인하지 못했습니다. 다시 확인해 주세요."),
      );
      return null;
    }
    if (!result.value) {
      setFormError("문의를 찾지 못했습니다. 창을 닫고 문의 목록을 다시 확인해 주세요.");
      return null;
    }
    return result.value;
  }

  async function checkUpdate(sent: Extract<Unresolved, { kind: "update" }>) {
    setFormError(undefined);
    const latest = await readLatest(sent.base.inquiryId);
    if (!latest) return;
    if (latest.version === sent.base.version) {
      // 같은 version으로만 다시 저장되므로 늦게 도착한 앞선 요청과 겹쳐도 두 번 바뀌지 않는다.
      setUnresolved(null);
      setFormError("아직 저장되지 않았습니다. 저장을 다시 눌러 주세요.");
    } else if (hasInquiryValues(latest, sent.body)) {
      await finish("문의가 저장된 것을 확인했습니다.");
    } else {
      setUnresolved(null);
      setIsConflict(true);
      setFormError("그 사이 문의가 바뀌었습니다. 최신 내용을 확인한 뒤 다시 저장해 주세요.");
    }
  }

  async function reload(inquiryId: number) {
    setFormError(undefined);
    const latest = await readLatest(inquiryId);
    if (!latest) return;
    setBase(latest);
    setValues(inquiryFormValues(latest));
    setProperty(currentProperty(latest));
    setErrors({});
    setIsConflict(false);
  }

  function submit() {
    if (unresolved?.kind === "create") return void create(unresolved.body);
    if (unresolved?.kind === "update") return void checkUpdate(unresolved);
    if (isConflict && base) return void reload(base.inquiryId);
    const nextErrors = validateInquiry(values);
    setErrors(nextErrors);
    setFormError(undefined);
    if (Object.keys(nextErrors).length > 0) return;
    if (!base) return void create(toInquiryCreate(values, hasVisitMethod));
    const body = toInquiryUpdate(values, base, hasVisitMethod);
    if (body) void update(base, body);
    else setFormError("바꾼 내용이 없습니다.");
  }

  const isLocked = write.isPending || unresolved !== null || isConflict;
  // 끝낸 조건은 새로 연결하지 않는다. 이미 연결된 조건은 아래에서 그대로 남긴다.
  const open = customer.demandConditions.filter((item) => !item.endedAt);
  const conditions = open.map((item) => ({
    value: String(item.conditionId),
    label: [
      DEAL_TYPE_LABEL[item.dealType],
      ...item.regions.map((region) => region.regionName).slice(0, 2),
    ].join(" · "),
  }));
  if (
    values.demandConditionId !== "" &&
    !conditions.some((item) => item.value === values.demandConditionId)
  ) {
    conditions.push({ value: values.demandConditionId, label: "연결한 희망조건" });
  }
  const visitMethods: Array<{ value: string; label: string }> = [
    { value: "", label: "정하지 않음" },
    ...VISIT_METHODS,
  ];
  if (!visitMethods.some((item) => item.value === values.visitMethod)) {
    visitMethods.push({ value: values.visitMethod, label: visitMethodLabel(values.visitMethod) });
  }

  return (
    <Modal
      isOpen
      size="form"
      title={inquiry ? "문의 상태 바꾸기" : "문의 추가"}
      onClose={() => {
        if (!write.isPending) onClose();
      }}
    >
      <form
        noValidate
        className="flex flex-col gap-5 pb-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <fieldset className="flex min-w-0 flex-col gap-5" disabled={isLocked}>
          {inquiry ? (
            <p className="text-caption text-ink-2">
              {INQUIRY_ROLE_LABEL[inquiry.role] ?? "문의"}의 진행 상태와 내용을 바꿉니다.
            </p>
          ) : (
            <SelectField
              label="어떤 문의인가요"
              layout="block"
              value={values.role}
              options={INQUIRY_ROLES.map((value) => ({
                value,
                label: INQUIRY_ROLE_LABEL[value] ?? value,
              }))}
              onValueChange={(value) => set("role", value)}
            />
          )}
          <SelectField
            label="진행 상태"
            layout="block"
            value={values.status}
            options={INQUIRY_STATUSES.map((value) => ({
              value,
              label: INQUIRY_STATUS_LABEL[value] ?? value,
            }))}
            onValueChange={(value) => set("status", value)}
          />
          {hasVisitMethod ? (
            <SelectField
              label="방문 방법 (선택)"
              layout="block"
              value={values.visitMethod}
              options={visitMethods}
              onValueChange={(value) => set("visitMethod", value)}
            />
          ) : null}
          <TextAreaField
            label="상태 메모 (선택)"
            rows={2}
            hint="비밀번호나 출입 번호는 적지 마세요."
            value={values.statusNote}
            onValueChange={(value) => set("statusNote", value)}
            error={errors.statusNote}
          />
          <TextField
            label="문의 이름 (선택)"
            placeholder="예: 역삼 전세"
            autoComplete="off"
            value={values.title}
            onValueChange={(value) => set("title", value)}
            error={errors.title}
          />
          {values.role === "DEMAND" && conditions.length > 0 ? (
            <SelectField
              label="희망조건 (선택)"
              layout="block"
              value={values.demandConditionId}
              options={[{ value: "", label: "연결 안 함" }, ...conditions]}
              onValueChange={(value) => set("demandConditionId", value)}
            />
          ) : null}
          <PropertyCombobox
            label="관련 매물 (선택)"
            value={property}
            disabled={isLocked}
            onSelect={(item) => {
              setProperty(propertyChoice(item));
              set("propertyId", String(item.propertyId));
            }}
            onClear={() => {
              setProperty(null);
              set("propertyId", "");
            }}
          />
        </fieldset>
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        {unresolved ? (
          <FormNotice>
            ‘저장 결과 확인’을 누르면 저장되었는지 확인하며 두 번 저장되지 않습니다.
          </FormNotice>
        ) : null}
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button variant="cancel" disabled={write.isPending} onClick={onClose}>
            닫기
          </Button>
          <Button type="submit" isLoading={write.isPending} onKeyDown={blockHeldKeyRepeat}>
            {unresolved ? "저장 결과 확인" : isConflict ? "최신 내용 불러오기" : "저장"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
