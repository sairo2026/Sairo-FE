"use client";

import {
  isOfficeAdmissionOpen,
  useCustomerIntake,
  useLaunchAvailability,
} from "@/shared/components/feedback/launch-availability";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PhotoUploadStopped, uncertainPhotoWrite, usePhotoUpload } from "./use-photo-upload";
import type { ReactNode } from "react";
import { createOwnerOccupant } from "@/features/customer/api/customer.api";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { useUnsavedChangesGuard } from "@/shared/hooks/use-unsaved-changes-guard";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { cn } from "@/shared/lib/cn";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { RecordEditGate } from "@/shared/components/feedback/record-permission";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { ManagerInviteAdd } from "@/shared/components/manager-invite-add";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import {
  FieldLabel,
  OFFICE_FIELD_GAP_CLASS,
  OFFICE_FIELD_LABEL_CLASS,
  OfficeFieldScope,
  useFieldGapClass,
} from "@/shared/components/ui/field-label";
import { Modal } from "@/shared/components/ui/modal";
import { Badge } from "@/shared/components/ui/badge";
import { Breadcrumb } from "@/shared/components/ui/breadcrumb";
import { TextField } from "@/shared/components/ui/text-field";
import { PROPERTY_ENTRY_COPY } from "@/shared/legal/notice-copy";
import { usePropertyBuildingLookup } from "./property-building-lookup";
import { usePropertyAddressInput } from "./property-address-field";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useRecordPermission } from "@/shared/session/record-permission";
import { useRecordScope } from "@/shared/session/record-scope";
import { OVERLAP_NOTICE, describeScopeDenied } from "@/shared/lib/record-scope-copy";
import { useWorkFeature } from "@/shared/session/work-features";
import {
  changePropertyCategory,
  checkDuplicateProperty,
  createOffer,
  createProperty,
  deletePhoto,
  fetchProperty,
  putFieldValue,
  setCoverPhoto,
  updatePhoto,
  updateProperty,
} from "../api/property.api";
import type { PropertyDetail } from "../api/property.api";
import {
  propertyKeys,
  useFieldDefinitions,
  usePropertyCategories,
  usePropertyDetail,
} from "../hooks/property-queries";
import { coverPhotoIdOf } from "../model/cover-photo";
import {
  EMPTY_PROPERTY_FORM,
  activeOfferOf,
  buildingNameRequest,
  fieldRawFromValue,
  formFromDetail,
  toCreateRequest,
  toOfferRequest,
  toFieldPayload,
  toUpdateRequest,
  validateFieldValue,
  validatePropertyForm,
} from "../model/form";
import type {
  FieldDefinition,
  PropertyFormErrors,
  PropertyFormField,
  PropertyFormValues,
} from "../model/form";
import { seoulToday } from "../model/format";
import {
  DEAL_TYPE_LABEL,
  OCCUPANCY_LABEL,
  OCCUPANCY_STATUSES,
  OWNER_OCCUPANT_ROLE_LABEL,
} from "../model/labels";
import { describePropertyError, fieldErrorMap, isApiCode } from "../model/messages";
import { CustomFieldsSection } from "./custom-fields-section";
import { PropertyVisibilityNote } from "./property-visibility-note";
import {
  CategoryQuickAdd,
  CustomerNamePicker,
  DealPriceFields,
  DealTypeChips,
} from "./property-form-parts";
import type { PartyPick } from "./property-form-parts";
import type { FieldValueMap } from "./custom-fields-section";
import {
  PHOTO_MAX_COUNT,
  canAppendPhotoOrder,
  QueuedPhotoList,
  SavedPhotoList,
  type PhotoEdit,
  toQueuedPhoto,
  selectPhotoFiles,
} from "./photo-section";
import type { PhotoPart, QueuedPhoto } from "./photo-section";

type DuplicateMatch = {
  propertyId: number;
  address: string | null;
  addressDetail?: string | null;
  categoryName: string;
  registrationStage: string;
};

const FORM_GRID_CLASS = "grid min-w-0 grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2";
const DIRECT_ENTRY = "direct-entry";
const DIRECT_ENTRY_HINT = '목록 맨 아래 "+ 직접 입력"으로 추가';
const SIDE_CARD_CLASS =
  "flex min-w-0 flex-col gap-3 rounded-card-flat border border-line bg-white p-4 sm:p-6";
const SIDE_CARD_TITLE_CLASS = "text-body font-bold text-ink";

type InputScope = "required" | "all";

const INPUT_SCOPES: ReadonlyArray<{ key: InputScope; label: string }> = [
  { key: "required", label: "필수만" },
  { key: "all", label: "전체 항목" },
];

/** 필수만 보기에서도 보이는 기본 정보·거래 조건 카드의 항목. 중복 확인 사유는 별도 확인 창에서 받는다. */
const REQUIRED_SCOPE_FIELDS: ReadonlySet<string> = new Set<PropertyFormField>([
  "name",
  "buildingName",
  "categoryId",
  "address",
  "addressDetail",
  "managingMembershipId",
  "dealType",
  "depositAmount",
  "monthlyRentAmount",
  "salePrice",
  "maintenanceFeeAmount",
  "maintenanceFeeItems",
  "duplicateOverrideReason",
]);

/** 필수만 보기에서 접히는 카드(면적·입주, 설명·메모)의 항목. */
const OPTIONAL_SCOPE_FIELDS = (Object.keys(EMPTY_PROPERTY_FORM) as PropertyFormField[]).filter(
  (key) => !REQUIRED_SCOPE_FIELDS.has(key),
);

function Section({
  title,
  description,
  isTight = false,
  hidden,
  children,
}: {
  title: string;
  description?: string;
  /** 카테고리 전용 정보처럼 안내 상자 하나만 담는 카드는 제목과의 간격을 12px로 좁힌다. */
  isTight?: boolean;
  hidden?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      hidden={hidden}
      className={cn(
        "flex min-w-0 scroll-mt-28 flex-col rounded-card-flat border border-line bg-white p-4 sm:p-6",
        isTight ? "gap-3" : "gap-5",
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-h3 font-semibold text-ink">{title}</h2>
        {description ? <p className="text-caption text-ink-2">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * 제목 오른쪽의 입력 범위 전환. 필수만을 고르면 선택 입력 카드를 접어 둔다. 입력한 값은 그대로 남아 함께 저장되므로,
 * 접힌 카드에 값이 있으면 전환 아래에 그 수를 알린다. 안내는 레이아웃을 밀지 않도록 아래 여백 위에 겹쳐 둔다.
 */
function InputScopeToggle({
  scope,
  onScopeChange,
  hiddenFilledCount,
}: {
  scope: InputScope;
  onScopeChange: (scope: InputScope) => void;
  hiddenFilledCount: number;
}) {
  return (
    <div className="relative">
      <div
        role="group"
        aria-label="입력 범위"
        className="flex items-center gap-1 rounded-control border border-line bg-surface p-1"
      >
        {INPUT_SCOPES.map((item) => {
          const isSelected = scope === item.key;
          return (
            <button
              key={item.key}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onScopeChange(item.key)}
              className={cn(
                "rounded-md border px-3.5 py-1.5 text-caption font-semibold transition-colors",
                isSelected
                  ? "border-line bg-white text-primary"
                  : "border-transparent text-ink-2 hover:text-primary",
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      <p
        role="status"
        className="absolute right-0 top-full mt-1 whitespace-nowrap text-caption text-ink-2"
      >
        {scope === "required" && hiddenFilledCount > 0
          ? `입력된 항목 ${hiddenFilledCount}개 숨김 · 함께 저장됩니다`
          : ""}
      </p>
    </div>
  );
}

function DuplicateDialog({
  matches,
  isOverlapped,
  reason,
  error,
  isPending,
  onReasonChange,
  onConfirm,
  onClose,
}: {
  matches: DuplicateMatch[];
  isOverlapped: boolean;
  reason: string;
  error?: string;
  isPending: boolean;
  onReasonChange: (value: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      size="notice"
      isOpen
      title={
        matches.length > 0
          ? "중복된 주소와 유형의 매물이 이미 등록되어 있습니다."
          : "다른 담당자의 기록과 겹칩니다"
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={isPending}>
            돌아가기
          </Button>
          <Button isLoading={isPending} onClick={onConfirm}>
            별도 매물로 등록
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {isOverlapped ? <p>{OVERLAP_NOTICE}</p> : null}
        <ul className="flex flex-col gap-2">
          {matches.map((match) => (
            <li key={match.propertyId} className="flex items-center justify-between gap-3">
              <span>
                {match.address} {match.addressDetail ?? ""} · {match.categoryName}
              </span>
              <Link
                href={`/properties/${match.propertyId}`}
                className="text-caption font-semibold text-primary hover:underline"
              >
                기존 매물 보기
              </Link>
            </li>
          ))}
        </ul>
        <TextField
          label="별도 등록 사유"
          hint="다른 권리나 거래 단위라서 따로 등록해야 하는 이유를 적어 주세요."
          value={reason}
          maxLength={200}
          onValueChange={onReasonChange}
          error={error}
        />
      </div>
    </Modal>
  );
}

function CategoryChangeDialog({
  propertyId,
  currentCategoryId,
  version,
  onClose,
  onChanged,
}: {
  propertyId: number;
  currentCategoryId: number;
  version: number;
  onClose: () => void;
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const categories = usePropertyCategories();
  const [target, setTarget] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<string>();
  const mutation = useMutation({
    mutationFn: () => changePropertyCategory(propertyId, Number(target), version),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: propertyKeys.all });
      onChanged();
    },
    onError: async (caught) => {
      if (isApiCode(caught, "VERSION_CONFLICT")) {
        await queryClient.invalidateQueries({ queryKey: propertyKeys.detail(propertyId) });
      }
      setError(describePropertyError(caught, "카테고리를 바꾸지 못했습니다."));
    },
  });
  const options = (categories.data?.items ?? [])
    .filter((item) => item.active && item.categoryId !== currentCategoryId)
    .map((item) => ({ value: String(item.categoryId), label: item.name }));
  return (
    <Modal
      size="notice"
      isOpen
      title="카테고리 변경"
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={mutation.isPending}>
            취소
          </Button>
          <Button
            isLoading={mutation.isPending}
            disabled={target === "" || isAdding}
            onClick={() => {
              setError(undefined);
              mutation.mutate();
            }}
          >
            변경
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p>이전 카테고리의 전용 입력값은 지우지 않고 보관되며 매물 상세에서 확인할 수 있습니다.</p>
        <div className="flex flex-wrap items-end gap-3">
          <SelectField
            label="새 카테고리"
            value={isAdding ? DIRECT_ENTRY : target}
            placeholder="카테고리를 선택해 주세요."
            options={[...options, { value: DIRECT_ENTRY, label: "+ 직접 입력" }]}
            onValueChange={(value) => {
              setIsAdding(value === DIRECT_ENTRY);
              if (value !== DIRECT_ENTRY) setTarget(value);
            }}
          />
          {isAdding ? (
            <CategoryQuickAdd
              onClose={() => setIsAdding(false)}
              onCreated={(id) => setTarget(String(id))}
            />
          ) : null}
        </div>
        {error ? <FormAlert>{error}</FormAlert> : null}
      </div>
    </Modal>
  );
}

type FormProps =
  | { mode: "create" }
  | {
      mode: "edit";
      detail: PropertyDetail;
      initialNotice?: string;
      onReload: (notice?: string) => void;
    };

export function PropertyForm(props: FormProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { isReadOnly, role } = useOfficeAccess();
  const isEdit = props.mode === "edit";
  const detail = props.mode === "edit" ? props.detail : null;
  const { isNarrowed } = useRecordScope();
  const permission = useRecordPermission(
    "PROPERTY",
    detail?.propertyId ?? null,
    detail?.managingMembershipId,
  );

  const [values, setValues] = useState<PropertyFormValues>(() =>
    detail ? formFromDetail(detail) : EMPTY_PROPERTY_FORM,
  );
  const [errors, setErrors] = useState<PropertyFormErrors>({});
  const [fieldRaw, setFieldRaw] = useState<FieldValueMap>({});
  const [fieldErrors, setFieldErrors] = useState<Record<number, string | undefined>>({});
  const [queued, setQueued] = useState<QueuedPhoto[]>([]);
  const [photoError, setPhotoError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [notice, setNotice] = useState<string | undefined>(
    props.mode === "edit" ? props.initialNotice : undefined,
  );
  const [isConflict, setIsConflict] = useState(false);
  const [duplicates, setDuplicates] = useState<DuplicateMatch[] | null>(null);
  const [isOverlapped, setIsOverlapped] = useState(false);
  const [duplicateError, setDuplicateError] = useState<string>();
  const [isCategoryDialogOpen, setIsCategoryDialogOpen] = useState(false);
  const [isCategoryEntryOpen, setIsCategoryEntryOpen] = useState(false);
  const [isManagerEntryOpen, setIsManagerEntryOpen] = useState(false);
  const [scope, setScope] = useState<InputScope>("all");
  const intake = useCustomerIntake();
  const launch = useLaunchAvailability();
  const admissionsOpen = isOfficeAdmissionOpen(launch);
  const canInviteManager = role === "OWNER" && !isReadOnly && admissionsOpen;
  const [owner, setOwner] = useState<PartyPick | null>(null);
  const [occupant, setOccupant] = useState<PartyPick | null>(null);
  // 소유자·점유자 선택도 저장되는 입력이므로 바뀌면 경고 대상에 포함한다.
  const [photoDrafts, setPhotoDrafts] = useState<Record<number, PhotoEdit>>({});
  function changePhotoDraft(id: number, draft: PhotoEdit | undefined) {
    setPhotoDrafts((previous) => {
      const next = { ...previous };
      if (draft) next[id] = draft;
      else delete next[id];
      return next;
    });
  }
  const hasPhotoDraft = Object.keys(photoDrafts).length > 0;
  const guardSnapshot = { values, fieldRaw, photos: queued.length, photoDrafts, owner, occupant };
  const { markSaved } = useUnsavedChangesGuard(guardSnapshot);
  const submittedSnapshot = useRef(guardSnapshot);
  const pendingActivate = useRef(false);
  const submissionInProgress = useRef(false);
  const [checkingDuplicate, setCheckingDuplicate] = useState(false);
  const photoSeq = useRef(0);
  const previewUrls = useRef(new Set<string>());
  useEffect(() => {
    const urls = previewUrls.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);
  const photoUpload = usePhotoUpload();
  // 목록을 다시 읽어도 사용자가 수정하기 시작한 시점의 버전은 보존한다.
  const [editVersion, setEditVersion] = useState(detail?.version);
  const [photoDraftId, setPhotoDraftId] = useState<number>();
  const [photoCheck, setPhotoCheck] = useState<"reload" | "review">();
  const [selectionError, setSelectionError] = useState<string>();

  const categories = usePropertyCategories();
  const members = useAssignableMembers();
  const categoryId = values.categoryId === "" ? null : Number(values.categoryId);
  const definitions = useFieldDefinitions(categoryId);
  const live = usePropertyDetail(detail?.propertyId ?? 0);
  const current = live.data ?? detail;
  const canChooseCover = useWorkFeature("coverPhoto").status === "on";
  const acceptsBuildingName = useWorkFeature("propertyBuildingName").status === "on";
  // 수정할 때는 지금 값을 받은 경우에만 보낸다. 받지 못한 채 보내면 적혀 있던 건물명을 지울 수 있다.
  const hasBuildingName = acceptsBuildingName && (!detail || detail.buildingName !== undefined);
  const activeOffer = current ? activeOfferOf(current) : null;
  const isOfferLocked = activeOffer !== null;

  const savedValueOf = (definition: FieldDefinition): string => {
    const saved = current?.customFields.find(
      (item) => item.fieldDefinitionId === definition.fieldDefinitionId,
    );
    return fieldRawFromValue(definition, saved?.value);
  };
  const rawOf = (definition: FieldDefinition): string =>
    fieldRaw[definition.fieldDefinitionId] ?? savedValueOf(definition);
  const displayedValues: FieldValueMap = {};
  for (const definition of definitions.data?.items ?? []) {
    displayedValues[definition.fieldDefinitionId] = rawOf(definition);
  }

  function setField<K extends PropertyFormField>(key: K, value: PropertyFormValues[K]) {
    setValues((currentValues) => ({ ...currentValues, [key]: value }));
    setErrors((currentErrors) => ({ ...currentErrors, [key]: undefined }));
  }

  function updateAddress(value: string) {
    setField("address", value);
    setField("duplicateOverrideReason", "");
  }

  function validateAll(activate: boolean) {
    const nextErrors = validatePropertyForm(values, {
      requireCategory: !isEdit,
      activate,
      checkOffer: !isOfferLocked,
    });
    const nextFieldErrors: Record<number, string | undefined> = {};
    for (const definition of definitions.data?.items ?? []) {
      if (!definition.active) continue;
      const problem = validateFieldValue(definition, rawOf(definition));
      if (problem) nextFieldErrors[definition.fieldDefinitionId] = problem;
    }
    setErrors(nextErrors);
    setFieldErrors(nextFieldErrors);
    return Object.keys(nextErrors).length === 0 && Object.keys(nextFieldErrors).length === 0;
  }

  function changedFieldWrites(): Array<{ definition: FieldDefinition; raw: string }> {
    const writes: Array<{ definition: FieldDefinition; raw: string }> = [];
    for (const definition of definitions.data?.items ?? []) {
      if (!definition.active) continue;
      const raw = rawOf(definition);
      const baseline = isEdit ? savedValueOf(definition) : "";
      if (raw !== baseline) writes.push({ definition, raw });
    }
    return writes;
  }

  async function saveDealAndParties(propertyId: number) {
    const offer = isOfferLocked ? null : toOfferRequest(values);
    photoUpload.ensureCurrent();
    if (offer) {
      await createOffer(propertyId, offer);
      photoUpload.ensureCurrent();
    }
    const startDate = seoulToday(new Date());
    for (const [pick, role] of [
      [owner, "OWNER"],
      [occupant, "OCCUPANT"],
    ] as const) {
      if (pick) {
        await createOwnerOccupant(propertyId, { customerId: pick.customerId, role, startDate });
        photoUpload.ensureCurrent();
      }
    }
  }

  const createKeys = useIdempotencyKeyHolder();
  const saveMutation = useMutation({
    mutationFn: async (input: { activate: boolean; overrideReason: string }) => {
      photoUpload.ensureCurrent();
      submittedSnapshot.current = guardSnapshot;
      const writes = changedFieldWrites();
      const submitValues = { ...values, duplicateOverrideReason: input.overrideReason };
      if (detail) {
        const updated = await updateProperty(
          detail.propertyId,
          {
            ...toUpdateRequest(submitValues, input.activate, detail.commonAreaSqm),
            ...buildingNameRequest(submitValues, hasBuildingName),
          },
          editVersion ?? detail.version,
        );
        let version = updated.version;
        let completed = 0;
        try {
          for (const write of writes) {
            photoUpload.ensureCurrent();
            const written = await putFieldValue(
              detail.propertyId,
              write.definition.fieldDefinitionId,
              toFieldPayload(write.definition, write.raw),
              version,
            );
            version = written.version;
            completed++;
          }
        } catch (cause) {
          throw Object.assign(new Error("partial"), {
            propertyId: detail.propertyId,
            completed,
            version,
            cause,
          });
        }
        try {
          await saveDealAndParties(detail.propertyId);
        } catch (caught) {
          throw Object.assign(new Error("partial"), {
            propertyId: detail.propertyId,
            cause: caught,
          });
        }
        return { propertyId: detail.propertyId, partial: false };
      }
      const request = {
        ...toCreateRequest(submitValues),
        ...buildingNameRequest(submitValues, hasBuildingName),
      };
      const created = await createProperty(request, createKeys.keyFor(request));
      photoUpload.ensureCurrent();
      createKeys.discard();
      try {
        let version = created.version;
        for (const write of writes) {
          photoUpload.ensureCurrent();
          const written = await putFieldValue(
            created.propertyId,
            write.definition.fieldDefinitionId,
            toFieldPayload(write.definition, write.raw),
            version,
          );
          version = written.version;
        }
        if (queued.length) await photoUpload.upload(created.propertyId, queued);
        await saveDealAndParties(created.propertyId);
        if (input.activate) {
          photoUpload.ensureCurrent();
          const latest = await fetchProperty(created.propertyId);
          photoUpload.ensureCurrent();
          await updateProperty(created.propertyId, { registrationStage: "ACTIVE" }, latest.version);
        }
      } catch (caught) {
        throw Object.assign(new Error("partial"), {
          propertyId: created.propertyId,
          cause: caught,
        });
      }
      return { propertyId: created.propertyId, partial: false };
    },
    onSuccess: async (result) => {
      if (!photoUpload.isCurrent()) return;
      // 저장한 값이 새 기준이다. 목록을 갱신하고 이동하는 사이 새로고침해도 저장된 내용에 경고하지 않는다.
      markSaved(submittedSnapshot.current);
      await queryClient.invalidateQueries({ queryKey: propertyKeys.all });
      if (photoUpload.isCurrent()) router.push(`/properties/${result.propertyId}`);
    },
    onError: async (caught) => {
      if (!photoUpload.isCurrent()) {
        setFormError("계정이나 권한이 변경되었습니다. 사무소와 저장 내역을 확인해 주세요.");
        return;
      }
      const partial = caught as {
        propertyId?: number;
        cause?: unknown;
        completed?: number;
        version?: number;
      };
      if (partial.propertyId !== undefined) {
        await queryClient.invalidateQueries({ queryKey: propertyKeys.all });
        if (!photoUpload.isCurrent()) return;
        if (partial.completed !== undefined && partial.version !== undefined) {
          const cached = queryClient.getQueryState<PropertyDetail>(
            propertyKeys.detail(partial.propertyId),
          );
          const verified =
            cached?.status === "success" &&
            !cached.isInvalidated &&
            cached.data?.version === partial.version;
          if (verified) setEditVersion(partial.version);
          else setIsConflict(true);
          const result = isWriteOutcomeUnknown(partial.cause)
            ? "다음 항목의 저장 결과는 확인되지 않았습니다."
            : describePropertyError(partial.cause, "다음 항목을 저장하지 못했습니다.");
          setFormError(
            `매물 기본 정보와 추가 항목 ${partial.completed}건은 저장되었습니다. ${result} ${verified ? "입력한 내용을 확인한 뒤 다시 저장해 주세요." : "다시 저장하기 전에 최신 매물 정보와 입력한 내용을 대조해 주세요."}`,
          );
          return;
        }
        if (partial.cause instanceof PhotoUploadStopped) {
          setPhotoDraftId(partial.propertyId);
          setPhotoError(partial.cause.notice);
          setFormError(
            "매물은 임시저장되었습니다. 매물 수정 화면에서 사진을 확인하고 거래 제안과 소유·점유 연결을 이어서 입력해 주세요.",
          );
          return;
        }
        if (isEdit) {
          setFormError(
            `${describePropertyError(partial.cause, "일부 내용을 저장하지 못했습니다.")} 매물 정보는 저장되었습니다. 거래 제안과 소유·점유 연결은 매물 상세에서 확인한 뒤 다시 시도해 주세요.`,
          );
          return;
        }
        setFormError(
          `${describePropertyError(partial.cause, "일부 내용을 저장하지 못했습니다.")} 매물은 임시저장되었습니다. 매물 수정 화면에서 이어서 입력해 주세요.`,
        );
        setNotice(undefined);
        router.push(`/properties/${partial.propertyId}/edit`);
        return;
      }
      if (isApiCode(caught, "VERSION_CONFLICT")) {
        setIsConflict(true);
        await queryClient.invalidateQueries({ queryKey: propertyKeys.all });
      }
      const mapped = fieldErrorMap(caught);
      if (Object.keys(mapped).length > 0) {
        setErrors((currentErrors) => ({ ...currentErrors, ...mapped }));
        // 서버가 접어 둔 카드의 항목에 오류를 돌려주면 전체 항목을 펼쳐 오류가 보이게 한다.
        if (Object.keys(mapped).some((key) => !REQUIRED_SCOPE_FIELDS.has(key))) setScope("all");
      }
      setFormError(
        (isEdit ? describeScopeDenied(caught, isNarrowed) : undefined) ??
          describePropertyError(caught, "매물을 저장하지 못했습니다. 다시 시도해 주세요."),
      );
    },
  });

  const photoMutation = useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: async (action: () => Promise<number>) => {
      photoUpload.ensureCurrent();
      return action();
    },
    onSuccess: async (writes) => {
      if (!photoUpload.isCurrent()) return;
      setPhotoError(undefined);
      if (!detail) return;
      try {
        const latest = await live.refetch({ throwOnError: true });
        if (!photoUpload.isCurrent()) return;
        // 사진 한 장의 변경마다 서버가 매물 버전을 하나씩 올린다.
        // 다른 직원의 변경이나 미확정 전송이 섞이면 기존 버전으로 충돌 검사를 유지한다.
        if (editVersion !== undefined && latest.data?.version === editVersion + writes) {
          setEditVersion(latest.data.version);
        } else {
          setIsConflict(true);
          setFormError("매물 버전이 변경되었습니다. 입력한 내용과 최신 정보를 확인해 주세요.");
        }
      } catch {
        setPhotoCheck("reload");
        setPhotoError(
          "저장됐지만 사진 목록을 불러오지 못했습니다. 다시 올리지 말고 목록을 확인해 주세요.",
        );
      }
      void queryClient.invalidateQueries({ queryKey: ["property", "slice"] });
      void queryClient.invalidateQueries({ queryKey: propertyKeys.buildings });
    },
    onError: (caught) => {
      if (!photoUpload.isCurrent()) {
        setPhotoError(
          "계정이나 권한이 변경되어 사진 전송을 중지했습니다. 사무소와 저장 내역을 확인해 주세요.",
        );
        setPhotoCheck("reload");
        return;
      }
      const stopped = caught instanceof PhotoUploadStopped;
      const uncertain = stopped ? caught.uncertain : uncertainPhotoWrite(caught);
      if (uncertain || (stopped && caught.completed > 0)) setPhotoCheck("reload");
      setPhotoError(
        stopped
          ? caught.notice
          : uncertain
            ? "사진 변경 결과가 확인되지 않았습니다. 목록을 확인한 뒤 진행해 주세요."
            : describePropertyError(caught, "사진을 처리하지 못했습니다."),
      );
      if (isApiCode(caught, "VERSION_CONFLICT")) {
        // 다른 사람이 바꾼 사진을 바로 보여 주되, 입력 중인 내용은 사용자가 최신 내용을 불러올 때까지 둔다.
        setIsConflict(true);
        void live.refetch();
      }
    },
  });

  async function reloadPhotos() {
    if (!photoUpload.isCurrent()) return;
    const result = await live.refetch();
    if (photoUpload.isCurrent() && result.isSuccess && !result.isFetching) {
      setPhotoCheck("review");
      if (result.data.version !== editVersion) {
        setIsConflict(true);
        setFormError(
          "매물 버전이 변경되었습니다. 저장 전에 입력한 내용과 최신 정보를 대조해 주세요.",
        );
      }
    }
  }

  async function submit(activate: boolean) {
    if (
      submissionInProgress.current ||
      isReadOnly ||
      duplicates ||
      photoMutation.isPending ||
      hasPhotoDraft ||
      photoDraftId !== undefined ||
      photoCheck
    )
      return;
    setFormError(undefined);
    setIsConflict(false);
    setNotice(undefined);
    if (!intake.allowed && (owner || occupant)) {
      setFormError(
        "소유자·점유자 연결을 지금 저장할 수 없습니다. 연결 선택을 비운 뒤 매물을 저장해 주세요.",
      );
      return;
    }
    if (!validateAll(activate)) {
      // 접어 둔 카드에 오류가 있을 수 있으니 모든 항목을 펼쳐 오류를 보여 준다.
      setScope("all");
      return;
    }
    pendingActivate.current = activate;
    submissionInProgress.current = true;
    try {
      if (!isEdit && values.address.trim() !== "" && values.duplicateOverrideReason === "") {
        setCheckingDuplicate(true);
        try {
          const result = await checkDuplicateProperty(
            values.address.trim(),
            values.addressDetail.trim(),
          );
          const overlapped = result.otherManagerOverlap === true;
          if (result.matches.length > 0 || overlapped) {
            setIsOverlapped(overlapped);
            setDuplicates(result.matches);
            return;
          }
        } catch (caught) {
          setFormError(
            describePropertyError(caught, "같은 주소의 매물이 있는지 확인하지 못했습니다."),
          );
          return;
        } finally {
          setCheckingDuplicate(false);
        }
      }
      await saveMutation
        .mutateAsync({ activate, overrideReason: values.duplicateOverrideReason })
        .catch(() => {});
    } finally {
      submissionInProgress.current = false;
    }
  }

  async function confirmDuplicate() {
    if (submissionInProgress.current || isReadOnly) return;
    if (values.duplicateOverrideReason.trim() === "") {
      setDuplicateError("별도 등록 사유를 입력해 주세요.");
      return;
    }
    submissionInProgress.current = true;
    setDuplicateError(undefined);
    setDuplicates(null);
    try {
      await saveMutation
        .mutateAsync({
          activate: pendingActivate.current,
          overrideReason: values.duplicateOverrideReason.trim(),
        })
        .catch(() => {});
    } finally {
      submissionInProgress.current = false;
    }
  }

  function addQueuedPhotos(files: File[]) {
    const { accepted, error } = selectPhotoFiles(files, queued.length);
    setPhotoError(error);
    const photos = accepted.map((file) => {
      const photo = toQueuedPhoto(file, `queued-${++photoSeq.current}`);
      if (photo.previewUrl) previewUrls.current.add(photo.previewUrl);
      return photo;
    });
    setQueued((existing) => [...existing, ...photos]);
  }

  function removeQueuedPhoto(key: string) {
    const url = queued.find((item) => item.key === key)?.previewUrl;
    if (url && previewUrls.current.delete(url)) URL.revokeObjectURL(url);
    setQueued((existing) => existing.filter((photo) => photo.key !== key));
  }

  function uploadSaved(files: File[]) {
    if (
      !detail ||
      isReadOnly ||
      photoMutation.isPending ||
      photoCheck ||
      submissionInProgress.current
    )
      return;
    const { accepted, error } = selectPhotoFiles(files, current?.photos.length ?? 0);
    setSelectionError(error);
    setPhotoError(undefined);
    if (accepted.length && !canAppendPhotoOrder(current?.photos ?? [], accepted.length)) {
      setPhotoError(
        "기존 사진의 정렬 순서가 너무 큽니다. 작은 번호로 다시 저장한 뒤 사진을 추가해 주세요.",
      );
      return;
    }
    if (accepted.length) {
      photoMutation.mutate(() =>
        photoUpload.upload(
          detail.propertyId,
          accepted.map((file) => ({ file })),
        ),
      );
    }
  }

  function chooseCover(propertyId: number, version: number, photoId: number) {
    photoMutation.mutate(async () => {
      try {
        const result = await setCoverPhoto(propertyId, photoId, version);
        return result.version === version ? 0 : 1;
      } catch (caught) {
        if (!uncertainPhotoWrite(caught)) throw caught;
        // 같은 요청을 다시 보내도 안전하므로 목록 확인을 거치지 않고 바로 다시 누를 수 있게 둔다.
        throw new PhotoUploadStopped(
          "대표 사진이 바뀌었는지 확인하지 못했습니다. 그대로이면 대표 사진으로 지정을 다시 눌러 주세요.",
          false,
        );
      }
    });
  }

  function renderPhotos(part: PhotoPart) {
    if (detail) {
      return (
        <SavedPhotoList
          drafts={photoDrafts}
          onDraft={changePhotoDraft}
          part={part}
          photos={[...(current?.photos ?? [])]
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((photo) => ({
              propertyId: detail.propertyId,
              photoId: photo.photoId,
              url: photo.url,
              description: photo.description,
              sortOrder: photo.sortOrder,
            }))}
          error={photoError}
          isBusy={isBusy || isReadOnly || !!photoCheck}
          onAdd={uploadSaved}
          onSave={(photoId, description, sortOrder) =>
            photoMutation.mutate(() =>
              updatePhoto(
                detail.propertyId,
                photoId,
                {
                  description: description.trim() === "" ? null : description.trim(),
                  sortOrder,
                },
                editVersion ?? detail.version,
              ).then(() => {
                changePhotoDraft(photoId, undefined);
                return 1;
              }),
            )
          }
          onDelete={(photoId) =>
            photoMutation.mutate(() =>
              deletePhoto(detail.propertyId, photoId).then(() => {
                changePhotoDraft(photoId, undefined);
                return 1;
              }),
            )
          }
          cover={
            canChooseCover
              ? {
                  photoId: coverPhotoIdOf(current?.photos ?? []),
                  onChange: (photoId) =>
                    chooseCover(detail.propertyId, editVersion ?? detail.version, photoId),
                }
              : undefined
          }
        />
      );
    }
    return (
      <QueuedPhotoList
        part={part}
        isBusy={isBusy || isReadOnly || photoDraftId !== undefined}
        photos={queued}
        error={photoError}
        onAdd={addQueuedPhotos}
        onChange={(key, description) =>
          setQueued((existing) =>
            existing.map((photo) => (photo.key === key ? { ...photo, description } : photo)),
          )
        }
        onRemove={removeQueuedPhoto}
      />
    );
  }

  function linkedNames(role: "OWNER" | "OCCUPANT"): string[] {
    return (current?.ownerOccupants ?? [])
      .filter((item) => item.role === role && !item.endDate)
      .map((item) => item.customerName);
  }

  const isBusy = checkingDuplicate || saveMutation.isPending || photoMutation.isPending;
  const lookupAvailable = launch.isSuccess && launch.data.buildingLookupAvailable === true;
  const building = usePropertyBuildingLookup({
    values,
    disabled: isReadOnly || isBusy,
    onApply: (patch) => {
      setScope("all");
      if (patch.address || patch.addressDetail) setField("duplicateOverrideReason", "");
      for (const key of Object.keys(patch) as (keyof typeof patch)[]) {
        const value = patch[key];
        if (value) setField(key, value);
      }
    },
  });
  const address = usePropertyAddressInput({
    value: values.address,
    onValueChange: updateAddress,
    error: errors.address,
    disabled: isReadOnly || isBusy,
  });
  const title = isEdit ? "매물 수정" : "매물 등록";
  const isDraft = !isEdit || current?.registrationStage === "DRAFT";
  const requiredFields = [
    { label: "매물명", complete: Boolean(values.name.trim()) },
    { label: "건물 카테고리", complete: isEdit || categoryId !== null },
    { label: `거래 유형 · ${DEAL_TYPE_LABEL[values.dealType]}`, complete: true },
  ];
  const photoCount = detail ? (current?.photos.length ?? 0) : queued.length;
  // 매물 수정은 저장된 값을 모두 보며 고치도록 입력 범위 전환 없이 전체 항목만 보여 준다.
  const isOptionalHidden = !isEdit && scope === "required";
  const hiddenFilledCount = isOptionalHidden
    ? OPTIONAL_SCOPE_FIELDS.filter((key) => values[key] !== EMPTY_PROPERTY_FORM[key]).length +
      (owner ? 1 : 0) +
      (occupant ? 1 : 0) +
      (definitions.data?.items ?? []).filter(
        (definition) => definition.active && rawOf(definition) !== "",
      ).length
    : 0;
  const neutralLinkClass =
    "inline-flex h-10 items-center justify-center rounded-control border border-line bg-white px-4 text-body font-semibold text-ink clickable-control";

  return (
    <OfficeFieldScope>
      <form
        noValidate
        className="flex min-w-0 flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(false);
        }}
      >
        <div className="flex min-w-0 flex-col gap-2">
          <Breadcrumb
            items={
              detail
                ? [
                    { label: "매물 관리", href: "/properties" },
                    { label: "매물 상세", href: `/properties/${detail.propertyId}` },
                    { label: title },
                  ]
                : [{ label: "매물 관리", href: "/properties" }, { label: title }]
            }
          />
          <header className="flex flex-wrap items-center justify-between gap-4">
            <h1 className="text-h1 font-bold text-ink">{title}</h1>
            {isEdit ? null : (
              <InputScopeToggle
                scope={scope}
                onScopeChange={setScope}
                hiddenFilledCount={hiddenFilledCount}
              />
            )}
          </header>
        </div>
        <details className="rounded-xl bg-status-progress-bg px-4 py-3 text-caption text-ink">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
            <span className="min-w-0">{PROPERTY_ENTRY_COPY.responsibilitySummary}</span>
            <span className="inline-flex h-8 shrink-0 items-center font-semibold text-primary clickable-link">
              자세히 보기
            </span>
          </summary>
          <p className="mt-1 pb-1 text-ink-2">{PROPERTY_ENTRY_COPY.responsibilityDetails}</p>
        </details>
        <PropertyVisibilityNote />
        {isReadOnly ? (
          <FormNotice>
            지금은 읽기만 가능합니다. 저장하려면 사무소의 구독·결제 상태를 확인해 주세요.
          </FormNotice>
        ) : null}
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        {isConflict && props.mode === "edit" ? (
          <div>
            <Button variant="outlined" size="sm" onClick={() => props.onReload()}>
              최신 내용 불러오기
            </Button>
          </div>
        ) : null}
        {notice ? <FormNotice>{notice}</FormNotice> : null}

        <div className="grid min-w-0 items-start gap-6 min-[1200px]:grid-cols-[minmax(0,2.044fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-6" inert={checkingDuplicate}>
            <Section title="기본 정보" description="매물을 구분하는 이름과 주소입니다.">
              <TextField
                label="매물명"
                placeholder="예: 성북 장위동 래미안 107동 503호"
                hint="목록과 방문 조율에서 보이는 이름입니다."
                required
                value={values.name}
                maxLength={100}
                onValueChange={(value) => setField("name", value)}
                error={errors.name}
              />
              <div className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-[minmax(0,1fr)_220px]">
                {address.field}
                <TextField
                  label="상세 주소 (선택)"
                  placeholder="동·호수"
                  value={values.addressDetail}
                  onValueChange={(value) => setField("addressDetail", value)}
                  error={errors.addressDetail}
                />
              </div>
              {hasBuildingName ? (
                <TextField
                  label="건물명 (선택)"
                  placeholder="예: 행복타워"
                  hint="주소와 따로 적어 두는 이름입니다. 매물 목록에 보이고 건물명으로도 검색할 수 있습니다."
                  value={values.buildingName}
                  maxLength={100}
                  onValueChange={(value) => setField("buildingName", value)}
                  error={errors.buildingName}
                />
              ) : null}
              {lookupAvailable ? <div>{building.button}</div> : null}
              <div className={FORM_GRID_CLASS}>
                {isEdit ? (
                  <div className={cn("flex flex-col", OFFICE_FIELD_GAP_CLASS)}>
                    <p className={OFFICE_FIELD_LABEL_CLASS}>건물 카테고리</p>
                    <div className="flex items-center gap-3">
                      <span className="text-body font-medium text-ink">
                        {current?.categoryName}
                      </span>
                      <Button
                        variant="outlined"
                        size="sm"
                        disabled={isReadOnly}
                        onClick={() => setIsCategoryDialogOpen(true)}
                      >
                        카테고리 변경
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex min-w-0 flex-col gap-2">
                    <SelectField
                      label="건물 카테고리"
                      required
                      value={isCategoryEntryOpen ? DIRECT_ENTRY : values.categoryId}
                      placeholder="선택"
                      options={[
                        ...(categories.data?.items ?? [])
                          .filter((item) => item.active)
                          .map((item) => ({ value: String(item.categoryId), label: item.name })),
                        ...(!isReadOnly ? [{ value: DIRECT_ENTRY, label: "+ 직접 입력" }] : []),
                      ]}
                      onValueChange={(value) => {
                        setIsCategoryEntryOpen(value === DIRECT_ENTRY);
                        if (value === DIRECT_ENTRY) return;
                        setField("categoryId", value);
                        setFieldRaw({});
                        setFieldErrors({});
                      }}
                      error={errors.categoryId}
                    />
                    {!isReadOnly ? (
                      <p className="text-caption text-ink-2">{DIRECT_ENTRY_HINT}</p>
                    ) : null}
                    {isCategoryEntryOpen ? (
                      <CategoryQuickAdd
                        onClose={() => setIsCategoryEntryOpen(false)}
                        onCreated={(id) => {
                          setField("categoryId", String(id));
                          setFieldRaw({});
                          setFieldErrors({});
                        }}
                      />
                    ) : null}
                  </div>
                )}
                <div className="flex min-w-0 flex-col gap-2">
                  <MemberSelectField
                    label="담당자"
                    value={
                      isManagerEntryOpen && canInviteManager
                        ? DIRECT_ENTRY
                        : values.managingMembershipId
                    }
                    options={[
                      { value: "", label: "선택 안 함" },
                      ...(members.data ?? []).map((item) => ({
                        value: String(item.membershipId),
                        label: item.displayName,
                      })),
                      ...(canInviteManager ? [{ value: DIRECT_ENTRY, label: "+ 직접 입력" }] : []),
                    ]}
                    onValueChange={(value) => {
                      setIsManagerEntryOpen(value === DIRECT_ENTRY);
                      if (value !== DIRECT_ENTRY) setField("managingMembershipId", value);
                    }}
                    error={errors.managingMembershipId}
                    disabled={!permission.canManage}
                  />
                  {canInviteManager ? (
                    <p className="text-caption text-ink-2">{DIRECT_ENTRY_HINT}</p>
                  ) : null}
                  {role === "OWNER" && !isReadOnly && !admissionsOpen ? (
                    <p className="text-caption text-ink-2" role="status">
                      {launch.isFetching
                        ? "직원 초대 가능 여부를 확인하고 있습니다."
                        : "직원 초대는 현재 이용할 수 없습니다. 이미 소속된 직원은 담당자로 선택할 수 있습니다."}
                    </p>
                  ) : null}
                  <ManagerInviteAdd
                    admissionsOpen={admissionsOpen}
                    open={isManagerEntryOpen}
                    onOpenChange={setIsManagerEntryOpen}
                  />
                </div>
              </div>
            </Section>
            <Section title="거래 조건">
              <DealTypeChips
                values={values}
                disabled={isReadOnly || isOfferLocked}
                lockedHint={
                  isOfferLocked
                    ? "진행 중인 거래 제안이 있어 거래 유형과 가격은 매물 상세의 거래 제안에서 바꿉니다."
                    : undefined
                }
                onChange={setField}
              />
              <DealPriceFields
                values={values}
                errors={errors}
                disabled={isReadOnly || isOfferLocked}
                onChange={setField}
              />

              <div className={FORM_GRID_CLASS}>
                <TextField
                  label="관리비"
                  unit="원"
                  kind="number"
                  placeholder="0"
                  value={values.maintenanceFeeAmount}
                  onValueChange={(value) => setField("maintenanceFeeAmount", value)}
                  error={errors.maintenanceFeeAmount}
                />
                <TextField
                  label="관리비 포함 항목"
                  placeholder="예: 수도, 인터넷"
                  value={values.maintenanceFeeItems}
                  onValueChange={(value) => setField("maintenanceFeeItems", value)}
                  error={errors.maintenanceFeeItems}
                />
              </div>
            </Section>
            <Section title="면적·입주" hidden={isOptionalHidden}>
              <p className="text-caption text-ink-2">
                면적은 모두 선택 항목입니다. 확인한 값만 ㎡ 단위로 소수 둘째 자리까지 적고, 모르는
                값은 비워 두세요.
              </p>
              <div className="grid grid-cols-2 gap-x-3 gap-y-5 md:grid-cols-4">
                <TextField
                  label="전용면적"
                  unit="㎡"
                  inputMode="decimal"
                  placeholder="선택"
                  value={values.exclusiveAreaSqm}
                  onValueChange={(value) => setField("exclusiveAreaSqm", value)}
                  error={errors.exclusiveAreaSqm}
                />
                <TextField
                  label="공용면적"
                  unit="㎡"
                  inputMode="decimal"
                  placeholder="선택"
                  value={values.commonAreaSqm}
                  onValueChange={(value) => setField("commonAreaSqm", value)}
                  error={errors.commonAreaSqm}
                />
                <TextField
                  label="공급면적"
                  unit="㎡"
                  inputMode="decimal"
                  placeholder="선택"
                  value={values.supplyAreaSqm}
                  onValueChange={(value) => setField("supplyAreaSqm", value)}
                  error={errors.supplyAreaSqm}
                />
                <TextField
                  label="대지면적"
                  unit="㎡"
                  inputMode="decimal"
                  placeholder="선택"
                  value={values.landAreaSqm}
                  onValueChange={(value) => setField("landAreaSqm", value)}
                  error={errors.landAreaSqm}
                />
                <TextField
                  label="연면적"
                  unit="㎡"
                  inputMode="decimal"
                  placeholder="선택"
                  value={values.grossFloorAreaSqm}
                  onValueChange={(value) => setField("grossFloorAreaSqm", value)}
                  error={errors.grossFloorAreaSqm}
                />
              </div>
              <div className={FORM_GRID_CLASS}>
                <div className="flex min-w-0 flex-col gap-2">
                  <DateTimeField
                    label="입주 가능일"
                    kind="date"
                    value={values.moveInDate}
                    onValueChange={(value) => setField("moveInDate", value)}
                    error={errors.moveInDate}
                  />
                  <div className="flex items-end">
                    <Checkbox
                      markerSize="small"
                      label={
                        <span className="text-caption">날짜 대신 &quot;협의&quot;로 표시</span>
                      }
                      checked={values.moveInNegotiable}
                      onCheckedChange={(value) => setField("moveInNegotiable", value)}
                    />
                  </div>
                </div>
                <SelectField
                  label="점유 상태"
                  value={values.occupancyStatus}
                  options={OCCUPANCY_STATUSES.map((value) => ({
                    value,
                    label: OCCUPANCY_LABEL[value],
                  }))}
                  onValueChange={(value) => setField("occupancyStatus", value)}
                />
                <DateTimeField
                  label="참고 임대 만기일"
                  kind="date"
                  value={values.referenceLeaseEndDate}
                  onValueChange={(value) => setField("referenceLeaseEndDate", value)}
                  error={errors.referenceLeaseEndDate}
                />
                <TextField
                  label="만기일 확인 출처"
                  placeholder="예: 임차인 구두 확인"
                  value={values.referenceLeaseEndSource}
                  onValueChange={(value) => setField("referenceLeaseEndSource", value)}
                  error={errors.referenceLeaseEndSource}
                />
              </div>
            </Section>
            <Section
              title="소유자·점유자"
              description={PROPERTY_ENTRY_COPY.partyHelp}
              hidden={isOptionalHidden}
            >
              <div className={FORM_GRID_CLASS}>
                <CustomerNamePicker
                  label={OWNER_OCCUPANT_ROLE_LABEL.OWNER}
                  placeholder="이름이나 연락처로 검색"
                  selected={owner}
                  existingNames={linkedNames("OWNER")}
                  disabled={isReadOnly || !intake.allowed}
                  onSelect={setOwner}
                />
                <CustomerNamePicker
                  label={OWNER_OCCUPANT_ROLE_LABEL.OCCUPANT}
                  placeholder="이름이나 연락처로 검색"
                  selected={occupant}
                  existingNames={linkedNames("OCCUPANT")}
                  disabled={isReadOnly || !intake.allowed}
                  onSelect={setOccupant}
                />
              </div>
              {intake.notice ? <FormNotice>{intake.notice}</FormNotice> : null}
              {!intake.allowed && (owner || occupant) ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setOwner(null);
                    setOccupant(null);
                  }}
                >
                  연결 선택 비우기
                </Button>
              ) : null}
            </Section>
            <Section title="설명·메모" hidden={isOptionalHidden}>
              <TextAreaField
                label="설명"
                placeholder="매물의 특징을 적어 주세요."
                value={values.description}
                onValueChange={(value) => setField("description", value)}
                error={errors.description}
              />
              <TextAreaField
                label="사무소 내부 메모"
                placeholder="사무소 안에서만 보입니다."
                value={values.memo}
                onValueChange={(value) => setField("memo", value)}
                error={errors.memo}
              />
            </Section>

            <Section title="카테고리 전용 정보" isTight hidden={isOptionalHidden}>
              {categoryId === null ? (
                <p className="rounded-xl bg-surface px-4 py-5 text-center text-caption text-ink-2">
                  기본 정보에서 건물 카테고리를 고르면 입력 항목이 나타납니다.
                </p>
              ) : definitions.isPending ? (
                <p role="status" className="text-caption text-ink-2">
                  입력 항목을 불러오는 중입니다.
                </p>
              ) : definitions.isError ? (
                <FormAlert>
                  전용 입력 항목을 불러오지 못했습니다.{" "}
                  <button
                    type="button"
                    className="underline clickable-link"
                    onClick={() => void definitions.refetch()}
                  >
                    다시 시도
                  </button>
                </FormAlert>
              ) : (
                <CustomFieldsSection
                  definitions={definitions.data.items}
                  values={displayedValues}
                  errors={fieldErrors}
                  disabled={isReadOnly}
                  onChange={(id, raw) => {
                    setFieldRaw((existing) => ({ ...existing, [id]: raw }));
                    setFieldErrors((existing) => ({ ...existing, [id]: undefined }));
                  }}
                />
              )}
            </Section>
          </div>
          <aside
            aria-label="사진 및 등록 전 확인"
            className="flex min-w-0 flex-col gap-4 min-[1200px]:sticky min-[1200px]:top-24 min-[1200px]:max-h-[calc(100dvh-7rem)] min-[1200px]:overflow-y-auto"
          >
            <section aria-labelledby="property-photo-title" className={SIDE_CARD_CLASS}>
              <div className="flex items-center justify-between gap-2">
                <h2 id="property-photo-title" className={SIDE_CARD_TITLE_CLASS}>
                  사진
                </h2>
                <span className="text-caption text-ink-2">
                  {photoCount} / {PHOTO_MAX_COUNT}장
                </span>
              </div>
              {renderPhotos("picker")}
              {selectionError ? (
                <p role="alert" className="text-caption text-danger">
                  {selectionError}
                </p>
              ) : null}
              {photoUpload.progress ? (
                <div className="flex flex-col gap-2">
                  <p role="status" className="text-caption">
                    {photoUpload.progress}
                  </p>
                  <Button variant="outlined" size="sm" onClick={photoUpload.cancel}>
                    사진 전송 중단
                  </Button>
                </div>
              ) : null}
              {photoDraftId !== undefined ? (
                <Link
                  className="text-caption font-semibold text-primary underline"
                  href={`/properties/${photoDraftId}/edit`}
                >
                  임시저장된 매물에서 사진 확인하기
                </Link>
              ) : null}
              {photoCheck === "reload" ? (
                <Button
                  size="sm"
                  variant="outlined"
                  isLoading={live.isFetching}
                  onClick={() => void reloadPhotos()}
                >
                  사진 목록 다시 조회
                </Button>
              ) : null}
              {photoCheck === "review" ? (
                <Button
                  size="sm"
                  variant="outlined"
                  onClick={() => {
                    setPhotoCheck(undefined);
                    setPhotoError(undefined);
                  }}
                >
                  등록된 사진을 확인했습니다
                </Button>
              ) : null}
              {detail || queued.length > 0 ? (
                <div className="min-w-0 min-[1200px]:max-h-[min(15rem,25dvh)] min-[1200px]:overflow-auto">
                  {renderPhotos("list")}
                </div>
              ) : null}
            </section>
            <section aria-labelledby="property-submit-title" className={SIDE_CARD_CLASS}>
              <h2 id="property-submit-title" className={SIDE_CARD_TITLE_CLASS}>
                {isEdit ? "저장 전 확인" : "등록 전 확인"}
              </h2>
              <dl className="flex flex-col gap-3">
                {requiredFields.map(({ label, complete }) => (
                  <div key={label} className="flex items-center justify-between gap-2">
                    <dt className="text-caption text-ink">{label}</dt>
                    <dd>
                      <Badge
                        tone={complete ? "green" : "amber"}
                        statusGroup={complete ? "success" : "warning"}
                      >
                        {complete ? "입력됨" : "필수"}
                      </Badge>
                    </dd>
                  </div>
                ))}
              </dl>
              <div aria-hidden="true" className="h-px bg-line" />
              {Object.entries(photoDrafts).map(([id, draft]) =>
                current?.photos.some((photo) => photo.photoId === Number(id)) ? null : (
                  <div key={id} role="alert" className="break-words text-caption text-danger">
                    목록에서 사라진 사진의 변경이 남아 있습니다. 설명과 순서를 확인하고 필요한
                    내용을 복사해 주세요.
                    <p>
                      사진 설명 {draft.description || "없음"} · 정렬 순서 {draft.sortOrder}
                    </p>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => changePhotoDraft(Number(id), undefined)}
                    >
                      이 사진의 수정 취소
                    </Button>
                  </div>
                ),
              )}
              {hasPhotoDraft ? (
                <p role="status">사진 설명이나 순서를 먼저 저장하거나 사진 수정을 취소해 주세요.</p>
              ) : null}
              {isDraft ? (
                <Button
                  size="form"
                  fullWidth
                  isLoading={isBusy}
                  disabled={
                    hasPhotoDraft || isReadOnly || !!photoCheck || photoDraftId !== undefined
                  }
                  onClick={() => void submit(true)}
                >
                  {isEdit ? "활성 등록으로 전환" : "활성 등록"}
                </Button>
              ) : null}
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="submit"
                  variant={isDraft ? "neutral" : "submit"}
                  size="action"
                  isLoading={isBusy}
                  disabled={
                    hasPhotoDraft || isReadOnly || !!photoCheck || photoDraftId !== undefined
                  }
                >
                  {isEdit ? "저장" : "임시저장"}
                </Button>
                <Link
                  href={detail ? `/properties/${detail.propertyId}` : "/properties"}
                  className={neutralLinkClass}
                >
                  취소
                </Link>
              </div>
              {isDraft ? (
                <p className="text-caption text-ink-2">
                  {isEdit ? "" : "필수 항목 2개를 채우면 임시저장할 수 있습니다. "}
                  활성 등록에는 주소와 담당자도 필요합니다.
                </p>
              ) : null}
            </section>
          </aside>
        </div>

        {duplicates ? (
          <DuplicateDialog
            matches={duplicates}
            isOverlapped={isOverlapped}
            reason={values.duplicateOverrideReason}
            error={duplicateError}
            isPending={saveMutation.isPending}
            onReasonChange={(value) => {
              setField("duplicateOverrideReason", value);
              setDuplicateError(undefined);
            }}
            onConfirm={() => void confirmDuplicate()}
            onClose={() => setDuplicates(null)}
          />
        ) : null}
        {isCategoryDialogOpen && detail ? (
          <CategoryChangeDialog
            propertyId={detail.propertyId}
            currentCategoryId={current?.categoryId ?? detail.categoryId}
            version={editVersion ?? detail.version}
            onClose={() => setIsCategoryDialogOpen(false)}
            onChanged={() => {
              setIsCategoryDialogOpen(false);
              setFieldRaw({});
              setFieldErrors({});
              if (props.mode === "edit") {
                props.onReload("카테고리를 바꿨습니다. 이전 입력값은 보관되었습니다.");
              }
            }}
          />
        ) : null}
      </form>
      {address.dialogs}
      {lookupAvailable ? building.dialog : null}
    </OfficeFieldScope>
  );
}

function TextAreaField({
  label,
  placeholder,
  value,
  onValueChange,
  error,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onValueChange: (value: string) => void;
  error?: string;
}) {
  const id = `textarea-${label}`;
  const fieldGapClass = useFieldGapClass();
  return (
    <div className={cn("flex flex-col", fieldGapClass)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <textarea
        id={id}
        rows={4}
        value={value}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onValueChange(event.target.value)}
        className="h-[120px] resize-y rounded-control border border-control bg-white px-4 py-3 text-body text-ink placeholder:text-ink-2 focus:border-primary"
      />
      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function PropertyCreateScreen() {
  return <PropertyForm mode="create" />;
}

export function PropertyEditScreen({ propertyId }: { propertyId: number }) {
  const query = usePropertyDetail(propertyId);
  const permission = useRecordPermission(
    "PROPERTY",
    query.data ? propertyId : null,
    query.data?.managingMembershipId,
  );
  const [resetKey, setResetKey] = useState(0);
  const [reloadNotice, setReloadNotice] = useState<string>();
  const [reloading, setReloading] = useState(false);
  return (
    <QueryGate query={query} loadingLabel="매물 정보를 불러오는 중입니다.">
      {(detail) =>
        detail.deletedAt ? (
          <FormAlert>
            보관된 매물은 수정할 수 없습니다. 매물 상세에서 복원한 뒤 수정해 주세요.{" "}
            <Link href={`/properties/${propertyId}`} className="underline clickable-link">
              상세로 돌아가기
            </Link>
          </FormAlert>
        ) : (
          <RecordEditGate permission={permission} backHref={`/properties/${propertyId}`}>
            <PropertyForm
              key={`${propertyId}-${resetKey}`}
              mode="edit"
              detail={detail}
              initialNotice={reloadNotice}
              onReload={async (notice) => {
                if (reloading) return;
                setReloading(true);
                try {
                  const result = await query.refetch();
                  if (!result.isSuccess || result.isFetching || result.isPaused) return;
                  setReloadNotice(notice);
                  setResetKey((value) => value + 1);
                } finally {
                  setReloading(false);
                }
              }}
            />
          </RecordEditGate>
        )
      }
    </QueryGate>
  );
}
