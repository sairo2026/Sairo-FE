"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { ApiError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { TextLink } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Checkbox } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { describeSupportError } from "../model/messages";
import {
  createEnterpriseLead,
  fetchEnterpriseLeadNotice,
  type EnterpriseLeadNoticeRequest,
} from "../api/support.api";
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
  return (
    error instanceof ApiError &&
    ([400, 422, 429].includes(error.status) ||
      ["NOTICE_VERSION_CHANGED", "FEATURE_NOT_OPEN"].includes(error.code))
  );
}

function requiresNoticeRefresh(error: unknown) {
  return (
    error instanceof ApiError && ["NOTICE_VERSION_CHANGED", "FEATURE_NOT_OPEN"].includes(error.code)
  );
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
  const [acknowledgedNotice, setAcknowledgedNotice] = useState<string>();
  const [validation, setValidation] = useState("");
  const [unconfirmedKey, setUnconfirmedKey] = useState<string>();
  const sending = useRef(false);
  const notice = useQuery({
    queryKey: ["enterprise-lead-notice"],
    queryFn: ({ signal }) => fetchEnterpriseLeadNotice(signal),
    retry: false,
  });
  const currentNotice = notice.data;
  const noticeIdentity = currentNotice && `${currentNotice.version}:${currentNotice.sha256}`;
  const noticeAcknowledged = noticeIdentity !== undefined && noticeIdentity === acknowledgedNotice;
  const intakeOpen = !notice.isError && currentNotice?.intakeOpen === true;
  const send = useMutation({
    mutationFn: ({ body, key }: { body: EnterpriseLeadNoticeRequest; key: EnterpriseInquiryKey }) =>
      createEnterpriseLead(body, key.id),
    onSuccess: (_, { key }) => completeEnterpriseInquiryKey(key),
    onError: (error, { key }) => {
      if (requiresNoticeRefresh(error) && unconfirmedKey !== key.id) {
        setAcknowledgedNotice(undefined);
        setValidation(
          error instanceof ApiError && error.code === "NOTICE_VERSION_CHANGED"
            ? "개인정보 처리 안내가 바뀌었습니다. 최신 안내를 읽고 다시 확인해 주세요."
            : "현재 온라인 문의를 접수하지 않습니다.",
        );
        return notice.refetch();
      }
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
  const uncertainNoticeChanged = uncertain && requiresNoticeRefresh(send.error);
  const uncertainRateLimited =
    uncertain && send.error instanceof ApiError && send.error.isRateLimited;
  const locked = !isHydrated || send.isPending || uncertain;

  function update(name: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || locked || send.isSuccess || !intakeOpen || notice.isFetching) return;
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
    if (!currentNotice || !noticeAcknowledged) {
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
      acknowledgedNoticeVersion: currentNotice.version,
      acknowledgedNoticeHash: currentNotice.sha256,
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
        <div className="flex flex-col gap-2">
          <FormNotice>도입 문의를 접수했습니다. 접수 번호는 {send.data.leadId}입니다.</FormNotice>
          <p>
            접수 확인 코드 <code className="break-all">{send.data.trackingKey}</code>
          </p>
          <p className="text-caption text-ink-2">접수 확인 코드는 본인만 보관해 주세요.</p>
        </div>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
          {notice.isPending ? (
            <FormNotice>개인정보 처리 안내를 불러오는 중입니다.</FormNotice>
          ) : null}
          {notice.isError ? <FormAlert>개인정보 처리 안내를 불러오지 못했습니다.</FormAlert> : null}
          {currentNotice && !currentNotice.intakeOpen && !notice.isError ? (
            <FormNotice>현재 온라인 문의를 접수하지 않습니다.</FormNotice>
          ) : null}
          {currentNotice && !notice.isError ? (
            <div className="flex flex-col gap-2 text-caption text-ink-2">
              <p className="font-semibold">개인정보 처리 안내 · 버전 {currentNotice.version}</p>
              <p className="whitespace-pre-wrap">{currentNotice.text}</p>
            </div>
          ) : null}
          <div className="flex flex-col gap-2 text-caption text-ink-2">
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
                disabled={locked || !intakeOpen}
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
                disabled={locked || !intakeOpen}
              />
            ))}
          </div>
          <TextAreaField
            label="문의 내용"
            value={values.content}
            onValueChange={(value) => update("content", value)}
            maxLength={10000}
            required
            disabled={locked || !intakeOpen}
          />
          <Checkbox
            label="기존 자료 이전이 필요합니다."
            checked={migrationNeeded}
            onCheckedChange={setMigrationNeeded}
            disabled={locked || !intakeOpen}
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
            checked={noticeAcknowledged}
            onCheckedChange={(checked) =>
              setAcknowledgedNotice(checked ? noticeIdentity : undefined)
            }
            disabled={locked || !intakeOpen || notice.isFetching}
          />
          {validation ? <FormAlert>{validation}</FormAlert> : null}
          {send.error && (uncertain || !requiresNoticeRefresh(send.error)) ? (
            <FormAlert>
              {uncertain
                ? uncertainNoticeChanged
                  ? "이전 문의가 이미 접수됐을 수 있습니다. 온라인에서 결과를 확인할 수 없으니 이메일로 접수 여부를 확인해 주세요."
                  : uncertainRateLimited
                    ? "접수 결과 확인 요청이 너무 많습니다. 잠시 후 같은 문의의 접수 결과를 다시 확인해 주세요."
                    : "이미 접수됐을 수 있으니 같은 문의의 접수 결과를 다시 확인해 주세요."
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
            ) : notice.isError ? (
              <Button
                type="button"
                onClick={() => void notice.refetch()}
                isLoading={notice.isFetching}
              >
                개인정보 처리 안내 다시 불러오기
              </Button>
            ) : (
              <Button
                type="submit"
                disabled={locked || !intakeOpen || notice.isFetching}
                guardDoubleClick
                isLoading={send.isPending}
              >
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
