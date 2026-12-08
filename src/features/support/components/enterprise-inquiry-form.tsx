"use client";

import { useMutation } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { ApiError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { TextLink } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Checkbox } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { describeSupportError } from "../model/messages";
import { createEnterpriseLead } from "../api/support.api";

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

export function EnterpriseInquiryForm() {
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
  const sending = useRef(false);
  const send = useMutation({
    mutationFn: createEnterpriseLead,
    onSettled: () => {
      sending.current = false;
    },
  });

  // 연결 유실이나 5xx일 때는 DB에 이미 저장됐을 수 있다.
  const canCorrect = send.error instanceof ApiError && [400, 422, 429].includes(send.error.status);
  const uncertain = send.isError && !canCorrect;
  const locked = send.isPending || uncertain;

  function update(name: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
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
    send.mutate({
      companyName: values.companyName.trim(),
      contactName: values.contactName.trim(),
      contactEmail: values.contactEmail.trim(),
      contactPhone: values.contactPhone.trim(),
      branchCount,
      expectedSeats,
      migrationNeeded,
      content: values.content.trim(),
      privacyNoticeAcknowledged,
    });
  }

  return (
    <Card title="도입 문의" tone="panel">
      {send.isSuccess ? (
        <FormNotice>도입 문의를 접수했습니다. 접수 번호는 {send.data.leadId}입니다.</FormNotice>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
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
            disabled={locked}
          />
          <Checkbox
            label="기존 자료 이전이 필요합니다."
            checked={migrationNeeded}
            onCheckedChange={setMigrationNeeded}
            disabled={locked}
          />
          <TextLink href="/legal/privacy">개인정보 처리방침 보기</TextLink>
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
                ? "접수 결과를 확인하지 못했습니다. 이미 접수됐을 수 있으니 같은 내용을 다시 제출하기 전에 이메일로 확인해 주세요."
                : describeSupportError(
                    send.error,
                    "도입 문의를 접수하지 못했습니다. 입력한 내용을 확인해 주세요.",
                  )}
            </FormAlert>
          ) : null}
          <div>
            <Button type="submit" disabled={locked} guardDoubleClick isLoading={send.isPending}>
              도입 문의 접수
            </Button>
          </div>
        </form>
      )}
      <TextLink href="mailto:sairowork26@gmail.com" className="mt-4 inline-flex">
        이메일로 문의하기
      </TextLink>
    </Card>
  );
}
