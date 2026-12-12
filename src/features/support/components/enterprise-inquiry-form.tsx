"use client";

import { useMutation } from "@tanstack/react-query";
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { ApiError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { TextLink } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Checkbox } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import type { EnterpriseLeadCreateRequest } from "@/lib/api/contracts/support.schema";
import { describeSupportError } from "../model/messages";
import { createEnterpriseLead } from "../api/support.api";
import {
  acquireEnterpriseInquiryKey,
  completeEnterpriseInquiryKey,
  type EnterpriseInquiryKey,
} from "../model/enterprise-inquiry-key";

const CONTACT_FIELDS = [
  {
    name: "companyName",
    label: "회사 또는 사무소 이름",
    maxLength: 200,
    autoComplete: "organization",
  },
  { name: "contactName", label: "담당자 이름", maxLength: 50, autoComplete: "name" },
  {
    name: "contactEmail",
    label: "담당자 이메일",
    maxLength: 254,
    autoComplete: "email",
    inputMode: "email",
  },
  { name: "contactPhone", label: "연락처", maxLength: 30, autoComplete: "tel", inputMode: "tel" },
] as const;
const COUNT_FIELDS = [
  { name: "branchCount", label: "사무소 또는 지점 수" },
  { name: "expectedSeats", label: "예상 사용자 수" },
] as const;

function isConfirmedRejection(error: unknown) {
  return error instanceof ApiError && [400, 422, 429].includes(error.status);
}

const subscribeNothing = () => () => {};

export function EnterpriseInquiryForm() {
  const isHydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  const [values, setValues] = useState({
    companyName: "",
    contactName: "",
    contactEmail: "",
    contactPhone: "",
    branchCount: "",
    expectedSeats: "",
    content: "",
  });
  const [migrationNeeded, setMigrationNeeded] = useState(false);
  const [privacyNoticeAcknowledged, setPrivacyNoticeAcknowledged] = useState(false);
  const [validation, setValidation] = useState("");
  const [unconfirmedKey, setUnconfirmedKey] = useState<string>();
  const sending = useRef(false);
  const send = useMutation({
    mutationFn: ({ body, key }: { body: EnterpriseLeadCreateRequest; key: EnterpriseInquiryKey }) =>
      createEnterpriseLead(body, key.id),
    onSuccess: (_, { key }) => completeEnterpriseInquiryKey(key),
    onError: (error, { key }) => {
      if (!isConfirmedRejection(error)) setUnconfirmedKey(key.id);
    },
    onSettled: () => {
      sending.current = false;
    },
  });

  // 연결 유실이나 5xx일 때는 DB에 이미 저장됐을 수 있다.
  const uncertain =
    send.isError &&
    (unconfirmedKey === send.variables?.key.id || !isConfirmedRejection(send.error));
  const locked = !isHydrated || send.isPending || uncertain;

  function update(name: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || locked || send.isSuccess) return;
    const branchCount = Number(values.branchCount);
    const expectedSeats = Number(values.expectedSeats);
    if (Object.values(values).some((value) => !value.trim())) {
      setValidation("모든 필수 항목을 입력해 주세요.");
      return;
    }
    if (
      ![branchCount, expectedSeats].every(
        (value) => Number.isInteger(value) && value >= 1 && value <= 100000,
      )
    ) {
      setValidation("지점 수와 사용자 수는 1에서 100,000 사이의 정수로 입력해 주세요.");
      return;
    }
    if (!privacyNoticeAcknowledged) {
      setValidation("문의에 필요한 개인정보 처리 안내를 확인해 주세요.");
      return;
    }
    setValidation("");
    sending.current = true;
    const body = {
      companyName: values.companyName.trim(),
      contactName: values.contactName.trim(),
      contactEmail: values.contactEmail.trim(),
      contactPhone: values.contactPhone.trim(),
      branchCount,
      expectedSeats,
      migrationNeeded,
      content: values.content.trim(),
      privacyNoticeAcknowledged,
    };
    try {
      const previous = send.variables;
      const key =
        previous &&
        previous.key.expiresAt > Date.now() &&
        JSON.stringify(previous.body) === JSON.stringify(body)
          ? previous.key
          : await acquireEnterpriseInquiryKey(body);
      send.mutate({ body, key });
    } catch {
      sending.current = false;
      setValidation("문의 접수를 준비하지 못했습니다. 이메일로 문의해 주세요.");
    }
  }

  function retry() {
    if (sending.current || !uncertain || !send.variables) return;
    if (send.variables.key.expiresAt <= Date.now()) {
      setValidation("다시 확인할 수 있는 시간이 지났습니다. 이메일로 접수 여부를 확인해 주세요.");
      return;
    }
    sending.current = true;
    send.mutate(send.variables);
  }

  return (
    <Card title="도입 문의" tone="panel">
      {send.isSuccess ? (
        <FormNotice>도입 문의를 접수했습니다. 접수 번호는 {send.data.leadId}입니다.</FormNotice>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2 text-caption text-ink-2">
            <p>
              도입 상담, 견적 안내와 계약 진행을 위해 회사 또는 사무소 이름, 담당자 이름, 이메일,
              연락처, 지점 수, 예상 사용자 수, 문의 내용과 자료 이전 필요 여부를 받습니다.
            </p>
            <p>필수 항목을 입력하지 않으면 문의를 접수할 수 없습니다.</p>
            <p>문의 내용에 주민등록번호, 전체 계좌번호나 카드번호를 적지 마세요.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {CONTACT_FIELDS.map(({ name, label, maxLength, autoComplete, ...input }) => (
              <TextField
                key={name}
                label={label}
                value={values[name]}
                onValueChange={(value) => update(name, value)}
                autoComplete={autoComplete}
                maxLength={maxLength}
                size="form"
                required
                disabled={locked}
                {...input}
              />
            ))}
            {COUNT_FIELDS.map(({ name, label }) => (
              <TextField
                key={name}
                label={label}
                value={values[name]}
                onValueChange={(value) => update(name, value.replace(/\D/g, ""))}
                inputMode="numeric"
                size="form"
                maxLength={6}
                required
                disabled={locked}
              />
            ))}
          </div>
          <TextAreaField
            label="문의 내용"
            value={values.content}
            onValueChange={(value) => update("content", value)}
            maxLength={10000}
            required
            disabled={locked}
          />
          <Checkbox
            label="기존 자료 이전이 필요합니다."
            checked={migrationNeeded}
            onCheckedChange={setMigrationNeeded}
            disabled={locked}
          />
          <a
            href="/legal/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="text-caption font-semibold text-primary hover:underline"
          >
            개인정보 처리방침 보기 (새 탭)
          </a>
          <Checkbox
            label="문의 접수에 필요한 개인정보 처리 안내를 확인했습니다."
            checked={privacyNoticeAcknowledged}
            onCheckedChange={setPrivacyNoticeAcknowledged}
            disabled={locked}
          />
          {validation ? <FormAlert>{validation}</FormAlert> : null}
          {send.error ? (
            <FormAlert>
              {uncertain
                ? "이미 접수됐을 수 있으니 같은 문의의 접수 결과를 다시 확인해 주세요."
                : describeSupportError(
                    send.error,
                    "도입 문의를 접수하지 못했습니다. 입력한 내용을 확인해 주세요.",
                  )}
            </FormAlert>
          ) : null}
          <div>
            {uncertain ? (
              <Button type="button" onClick={retry}>
                접수 결과 다시 확인
              </Button>
            ) : (
              <Button type="submit" disabled={locked} guardDoubleClick isLoading={send.isPending}>
                도입 문의 접수
              </Button>
            )}
          </div>
        </form>
      )}
      <TextLink href="mailto:sairowork26@gmail.com" className="mt-4 inline-flex">
        이메일로 문의하기
      </TextLink>
    </Card>
  );
}
