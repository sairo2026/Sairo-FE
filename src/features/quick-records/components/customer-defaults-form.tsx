"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { PROCESSING_BASES, PROCESSING_BASIS_LABEL } from "@/features/customer/model/labels";
import { CUSTOMER_COLLECTION_COPY } from "@/features/customer/model/legal-copy";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { describeAuthError, fieldErrorMap, isApiCode } from "@/shared/lib/api-messages";
import {
  blockHeldKeyRepeat,
  isWriteOutcomeUnknown,
  withWriteReference,
} from "@/shared/lib/write-outcome";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { fetchCustomerDefaults, saveCustomerDefaults } from "../api/quick-records.api";
import type { CustomerDefaults, CustomerDefaultsRequest } from "../api/wire";
import { quickRecordKeys } from "../hooks/quick-record-queries";
import {
  defaultsFormFrom,
  isSameDefaults,
  toDefaultsRequest,
  validateDefaultsForm,
} from "../model/form";
import type { DefaultsFormErrors, DefaultsFormValues } from "../model/form";

/** 저장을 이어 가기 전에 서버의 지금 값을 확인해야 하는 상태. sent는 저장하려고 보낸 값이다. */
type Recheck = { sent: CustomerDefaultsRequest };

const FIELD_LABEL: Record<keyof DefaultsFormValues, string> = {
  dataSource: "수집 경로",
  dataPurpose: "수집 목적",
  processingBasis: "처리 근거",
  retentionMonths: "보유 기한",
};
const FIELD_KEYS = Object.keys(FIELD_LABEL) as Array<keyof DefaultsFormValues>;

function displayValue(key: keyof DefaultsFormValues, value: string): string {
  if (value === "") return "없음";
  if (key === "processingBasis") return PROCESSING_BASIS_LABEL[value] ?? "확인 필요";
  return key === "retentionMonths" ? `${value}개월` : value;
}

/**
 * 대표가 정하는 고객 수집 안내 기본값. 항목 이름과 안내는 고객 등록 화면과 같고, 화면이 값을 미리 고르지 않는다.
 */
export function CustomerDefaultsForm({
  defaults,
  onSaved,
  onCancel,
}: {
  defaults: CustomerDefaults | undefined;
  onSaved: (saved: CustomerDefaults) => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [version, setVersion] = useState<number | null>(defaults?.version ?? null);
  const [values, setValues] = useState<DefaultsFormValues>(() => defaultsFormFrom(defaults));
  const [errors, setErrors] = useState<DefaultsFormErrors>({});
  const [formError, setFormError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [recheck, setRecheck] = useState<Recheck | null>(null);
  /** 그 사이 바뀐 값을 불러왔을 때, 다른 점을 알리려고 남겨 둔 내 입력과 불러온 값 */
  const [review, setReview] = useState<{
    mine: DefaultsFormValues;
    stored: DefaultsFormValues;
  } | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function setField(key: keyof DefaultsFormValues, value: string) {
    setValues((existing) => ({ ...existing, [key]: value }));
    setErrors((existing) => ({ ...existing, [key]: undefined }));
  }

  /** 한 번에 하나만 보낸다. 기다리는 사이 계정이 바뀌었거나 창이 닫혔으면 결과를 쓰지 않는다. */
  async function run<T>(
    task: () => Promise<T>,
    done: (result: T) => void,
    failed: (e: unknown) => void,
  ) {
    if (busy.current) return;
    busy.current = true;
    setIsBusy(true);
    setFormError(undefined);
    setNotice(undefined);
    const epoch = readTabPrincipalEpoch("member");
    const isCurrent = () => mounted.current && readTabPrincipalEpoch("member") === epoch;
    try {
      const result = await task();
      if (isCurrent()) done(result);
    } catch (error) {
      if (isCurrent()) failed(error);
    } finally {
      busy.current = false;
      if (mounted.current) setIsBusy(false);
    }
  }

  function finish(saved: CustomerDefaults) {
    queryClient.setQueryData(quickRecordKeys.defaults, saved);
    onSaved(saved);
  }

  function save() {
    if (recheck) return;
    const nextErrors = validateDefaultsForm(values);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    const request = toDefaultsRequest(values);
    void run(
      () => saveCustomerDefaults(request, version),
      finish,
      (error) => {
        if (isWriteOutcomeUnknown(error)) {
          setRecheck({ sent: request });
          setFormError(
            withWriteReference(
              "저장 결과를 확인하지 못했습니다. '저장된 값 확인'을 눌러 반영되었는지 확인해 주세요.",
              error,
            ),
          );
          return;
        }
        if (isApiCode(error, "VERSION_CONFLICT")) {
          setRecheck({ sent: request });
          setFormError(
            "다른 사용자가 먼저 수정했습니다. '저장된 값 확인'을 눌러 최신 값을 불러와 주세요.",
          );
          return;
        }
        setErrors(fieldErrorMap(error));
        setFormError(
          describeAuthError(error, "기본값을 저장하지 못했습니다. 입력을 확인해 주세요."),
        );
      },
    );
  }

  function check(target: Recheck) {
    void run(
      () => fetchCustomerDefaults(),
      (latest) => {
        if (isSameDefaults(latest, target.sent)) return finish(latest);
        queryClient.setQueryData(quickRecordKeys.defaults, latest);
        setRecheck(null);
        // 버전이 그대로면 아무도 바꾸지 않은 것이라 입력을 이어서 저장해도 덮어쓰는 값이 없다.
        if ((latest.version ?? null) === version) {
          setNotice("아직 저장되지 않았습니다. 입력한 내용을 확인하고 다시 저장해 주세요.");
          return;
        }
        // 바뀐 값을 화면에 채워, 사용자가 내 입력을 다시 고르기 전에는 덮어쓰지 않게 한다.
        const stored = defaultsFormFrom(latest);
        setVersion(latest.version ?? null);
        setReview({ mine: values, stored });
        setValues(stored);
        setErrors({});
        setNotice(
          "그 사이 저장된 값이 바뀌어 최신 값을 불러왔습니다. 다른 점을 확인하고, 바꿀 내용이 있으면 고친 뒤 저장해 주세요.",
        );
      },
      (error) =>
        setFormError(
          describeAuthError(error, "저장된 값을 확인하지 못했습니다. 다시 시도해 주세요."),
        ),
    );
  }

  const differing = review
    ? FIELD_KEYS.filter((key) => review.mine[key].trim() !== review.stored[key])
    : [];
  return (
    <form
      noValidate
      className="flex flex-col gap-5 pb-2"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <p className="text-caption text-ink-2">
        전화 중 빠른 저장으로 등록하는 고객에게 똑같이 적용할 값입니다. 사무소의 실제 상황에 맞게
        직접 정해 주세요.
      </p>
      {formError ? <FormAlert>{formError}</FormAlert> : null}
      {notice ? <FormNotice>{notice}</FormNotice> : null}
      {review && differing.length > 0 ? (
        <section
          aria-label="저장된 값과 다른 내 입력"
          className="flex flex-col items-start gap-3 rounded-card-flat bg-surface px-5 py-4 text-caption text-ink"
        >
          <ul className="flex flex-col gap-2">
            {differing.map((key) => (
              <li key={key} className="break-words">
                <strong>{FIELD_LABEL[key]}</strong>: 지금 저장된 값{" "}
                {displayValue(key, review.stored[key])} · 내 입력{" "}
                {displayValue(key, review.mine[key].trim())}
              </li>
            ))}
          </ul>
          <Button
            size="sm"
            variant="outlined"
            disabled={isBusy || recheck !== null}
            onClick={() => {
              setValues(review.mine);
              setErrors({});
              setNotice(
                "내 입력을 다시 넣었습니다. 저장하면 지금 저장된 값을 내 입력으로 바꿉니다.",
              );
            }}
          >
            내 입력 다시 넣기
          </Button>
        </section>
      ) : null}
      <fieldset className="flex min-w-0 flex-col gap-5" disabled={isBusy || recheck !== null}>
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
            layout="block"
            required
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
          <TextField
            label="보유 기한"
            kind="number"
            unit="개월"
            required
            maxLength={3}
            value={values.retentionMonths}
            hint="고객을 저장한 날부터 계산합니다."
            onValueChange={(value) => setField("retentionMonths", value)}
            error={errors.retentionMonths}
          />
          <p className="text-caption text-ink-2">{CUSTOMER_COLLECTION_COPY.retentionHint}</p>
        </div>
      </fieldset>
      <div className="flex flex-wrap justify-center gap-3">
        <Button
          variant="cancel"
          disabled={isBusy}
          onClick={() => {
            // 저장 결과를 확인하지 않고 돌아가면 가지고 있던 값이 지금 값인지 알 수 없다.
            if (recheck) {
              void queryClient.invalidateQueries({ queryKey: quickRecordKeys.defaults });
            }
            onCancel();
          }}
        >
          취소
        </Button>
        {recheck ? (
          <Button isLoading={isBusy} onClick={() => check(recheck)}>
            저장된 값 확인
          </Button>
        ) : (
          <Button type="submit" isLoading={isBusy} onKeyDown={blockHeldKeyRepeat}>
            기본값 저장
          </Button>
        )}
      </div>
    </form>
  );
}
