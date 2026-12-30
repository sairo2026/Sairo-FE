"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useCustomerDetail } from "@/features/customer/hooks/customer-queries";
import { usePropertyDetail } from "@/features/property/hooks/property-queries";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Breadcrumb } from "@/shared/components/ui/breadcrumb";
import { Button, ButtonLink } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import {
  blockHeldKeyRepeat,
  describeWriteOutcomeUnknown,
  isWriteOutcomeUnknown,
} from "@/shared/lib/write-outcome";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { createCoordination, listCoordinations } from "../api/visit.api";
import { useCoordinationList, visitKeys } from "../hooks/visit-queries";
import { MAX_CANDIDATES, MAX_PERIOD_DAYS } from "../model/labels";
import {
  CUSTOMER_LINK_EXPIRY_RULE,
  CUSTOMER_LINK_SHORT_EXPIRY_NOTICE,
} from "../model/customer-link-rules";
import { describeVisitError, isApiCode } from "../model/messages";
import { prefillNoticeMessages } from "../model/prefill-notices";
import { addDays, todayKst, validatePeriod } from "../model/time";
import { CoordinationStepper } from "./coordination-stepper";
import { CandidatePicker, CustomerPicker } from "./pickers";
import type { CandidateChoice, PickedCustomer } from "./pickers";

type Errors = {
  customer?: string;
  candidates?: string;
  start?: string;
  end?: string;
};

/** 조율 상세의 카드 규격(둥근 16, 테두리, 안쪽 여백 24, 좁은 화면 16)이다. */
const CARD_CLASS =
  "flex min-w-0 flex-col gap-5 rounded-card-flat border border-line bg-white p-4 sm:p-6";
/** 선택 카드의 제목. 조율 상세의 카드 제목(20, 굵게)과 같고 PC에서도 라벨 규격(14)으로 줄지 않는다. */
const CARD_TITLE_CLASS = "text-h3! font-semibold!";
const SIDE_CARD_CLASS =
  "flex min-w-0 flex-col gap-3 rounded-card-flat border border-line bg-white p-4 sm:p-6";

const ONGOING_STATUSES = [
  "TIME_COLLECTING",
  "COORDINATABLE",
  "FINAL_CONFIRMATION_REQUIRED",
  "APPLYING",
  "CONFIRMED",
  "RESCHEDULE_REQUIRED",
];

export function CoordinationCreateScreen({
  initialPropertyId,
  initialCustomerId,
}: {
  initialPropertyId?: number;
  initialCustomerId?: number;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { role, isReadOnly } = useOfficeAccess();
  const isDeputy = role === "DEPUTY";
  const members = useAssignableMembers();
  const today = todayKst();
  const maxEnd = addDays(today, MAX_PERIOD_DAYS);
  const preProperty = usePropertyDetail(initialPropertyId ?? 0);
  const preCustomer = useCustomerDetail(initialCustomerId ?? 0);
  const preselectedProperty: CandidateChoice | null =
    preProperty.data && preProperty.data.registrationStage === "ACTIVE"
      ? { propertyId: preProperty.data.propertyId, name: preProperty.data.name }
      : null;
  const preselectedCustomer =
    preCustomer.data && preCustomer.data.status === "ACTIVE"
      ? { customerId: preCustomer.data.customerId, name: preCustomer.data.name }
      : null;
  // undefined는 아직 손대지 않음(주소로 미리 고른 고객을 쓴다), null은 사용자가 해제했거나 서버가 거절한 상태다.
  const [pickedCustomer, setCustomer] = useState<PickedCustomer | null | undefined>(undefined);
  const [pickedCandidates, setCandidates] = useState<CandidateChoice[] | null>(null);
  const customer: PickedCustomer | null =
    pickedCustomer === undefined ? preselectedCustomer : pickedCustomer;
  const existing = useCoordinationList(
    {
      page: 0,
      size: 25,
      customerId: customer?.customerId,
      status: ONGOING_STATUSES.join(","),
    },
    true,
  );
  const allowDeferred = existing.isSuccess && existing.data.deferredCustomerEnabled === true;
  const ongoing = customer
    ? existing.data?.filteredCustomerId === customer.customerId
      ? existing.data.totalElements
      : (existing.data?.items ?? []).filter(
          (item) =>
            item.customerId === customer.customerId && ONGOING_STATUSES.includes(item.status),
        ).length
    : 0;
  const candidates = pickedCandidates ?? (preselectedProperty ? [preselectedProperty] : []);
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(addDays(today, 7));
  const [manager, setManager] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string>();
  // 응답을 받지 못해 서버가 조율을 만들었는지 모르는 상태. 같은 내용을 다시 만들면 조율이 중복될 수 있다.
  const [unconfirmedCustomer, setUnconfirmedCustomer] = useState<number | null>();
  const isUnconfirmed = unconfirmedCustomer !== undefined;
  const [openedList, setOpenedList] = useState(false);
  const recheck = useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: (customerId: number | null) =>
      listCoordinations({ customerId: customerId ?? undefined, page: 0, size: 25 }),
  });
  const submitting = useRef(false);

  const mutation = useMutation({
    // 조율 생성은 같은 요청을 알아보는 키가 없어 자동으로 다시 보내면 조율이 하나 더 만들어진다.
    retry: false,
    mutationFn: createCoordination,
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: visitKeys.all });
      router.push(`/coordinations/${created.coordinationId}`);
    },
    onError: (caught, submitted) => {
      if (isWriteOutcomeUnknown(caught)) {
        // 서버가 거절한 것이 아니라 결과를 모르는 실패다. 목록과 이 고객의 진행 중 조율 수를 새로 받아 두고 확인하게 한다.
        const id = submitted.customerId ?? null;
        setUnconfirmedCustomer(id);
        setOpenedList(false);
        recheck.mutate(id);
        setFormError(describeWriteOutcomeUnknown("방문 조율 목록", caught));
        void queryClient.invalidateQueries({ queryKey: visitKeys.all });
        return;
      }
      submitting.current = false;
      if (isApiCode(caught, "CUSTOMER_ARCHIVED") && submitted.customerId === customer?.customerId)
        setCustomer(null);
      setFormError(describeVisitError(caught, "조율을 만들지 못했습니다. 다시 시도해 주세요."));
    },
  });

  function toggle(choice: CandidateChoice) {
    setCandidates(
      candidates.some((item) => item.propertyId === choice.propertyId)
        ? candidates.filter((item) => item.propertyId !== choice.propertyId)
        : candidates.length >= MAX_CANDIDATES
          ? candidates
          : [...candidates, choice],
    );
    setErrors((current) => ({ ...current, candidates: undefined }));
  }

  function submit() {
    if (submitting.current || isUnconfirmed || isReadOnly) return;
    const period = validatePeriod(start, end, todayKst());
    const next: Errors = {
      customer: customer || allowDeferred ? undefined : "고객을 선택해 주세요.",
      candidates: candidates.length === 0 ? "후보 매물을 1개 이상 선택해 주세요." : undefined,
      ...period,
    };
    setErrors(next);
    setFormError(undefined);
    if (Object.values(next).some(Boolean)) return;
    submitting.current = true;
    mutation.mutate({
      ...(customer ? { customerId: customer.customerId } : {}),
      candidatePropertyIds: candidates.map((item) => item.propertyId),
      managerMembershipId: !isDeputy && manager !== "" ? Number(manager) : null,
      periodStartDate: start,
      periodEndDate: end,
    });
  }

  const memberOptions = [
    { value: "", label: "나 (기본값)" },
    ...(members.data ?? []).map((item) => ({
      value: String(item.membershipId),
      label: item.displayName,
    })),
  ];

  const startsSoon = start !== "" && start <= addDays(today, 1);
  const prefillNotices = prefillNoticeMessages({
    propertyRequested: initialPropertyId !== undefined,
    propertyLoading: initialPropertyId !== undefined && preProperty.isPending,
    propertyFailed: preProperty.isError,
    propertyInactive: preProperty.data !== undefined && preselectedProperty === null,
    propertyName: preselectedProperty?.name,
    customerRequested: initialCustomerId !== undefined,
    customerLoading: initialCustomerId !== undefined && preCustomer.isPending,
    customerFailed: preCustomer.isError,
    customerInactive: preCustomer.data !== undefined && preselectedCustomer === null,
    customerName: pickedCustomer === undefined ? preselectedCustomer?.name : undefined,
  });

  const periodReady = start !== "" && end !== "";
  const checks = [
    {
      label: "고객",
      complete: customer !== null || allowDeferred,
      text: customer ? "선택됨" : allowDeferred ? "나중에 연결" : "필수",
    },
    {
      label: "후보 매물",
      complete: candidates.length > 0,
      text: candidates.length > 0 ? `${candidates.length}개` : "필수",
    },
    { label: "방문 가능 기간", complete: periodReady, text: periodReady ? "입력됨" : "필수" },
  ];

  const missing = isReadOnly
    ? []
    : checks.filter((item) => !item.complete).map((item) => item.label);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {/* 조율 상세 화면과 같은 헤더 규격(경로, 제목 28, 설명 14, 진행 단계)이다. */}
      <header className="flex flex-col gap-2">
        <Breadcrumb
          items={[{ label: "방문 조율", href: "/coordinations" }, { label: "조율 생성" }]}
        />
        <h1 className="min-w-0 text-h1 font-bold text-ink">조율 만들기</h1>
        <p className="text-caption text-ink-2">
          {allowDeferred
            ? "후보 매물과 기간을 정하고 먼저 집주인·세입자에게 가능 시간을 받을 수 있습니다."
            : "고객 한 명과 후보 매물을 골라 조율을 시작합니다."}
        </p>
        <div className="pt-2">
          <CoordinationStepper current={0} />
        </div>
      </header>
      {isReadOnly ? <FormNotice>읽기만 가능한 상태라 조율을 만들 수 없습니다.</FormNotice> : null}
      {prefillNotices.map((message) => (
        <FormNotice key={message}>{message}</FormNotice>
      ))}
      <div className="grid min-w-0 items-start gap-6 min-[1200px]:grid-cols-[minmax(0,2.044fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <section className={CARD_CLASS}>
            {allowDeferred && !customer ? (
              <FormNotice>
                고객은 나중에 연결할 수 있습니다. 고객 링크는 연결 후에 발급합니다.
              </FormNotice>
            ) : null}
            <CustomerPicker
              value={customer}
              onChange={(next) => {
                setCustomer(next);
                setErrors((current) => ({ ...current, customer: undefined }));
              }}
              onClear={() => setCustomer(null)}
              error={errors.customer}
              titleClassName={CARD_TITLE_CLASS}
            />
            {ongoing > 0 ? (
              <FormNotice>
                {`이 고객의 진행 중인 조율이 ${ongoing}건 있습니다. 새로 만들기 전에 기존 조율에 후보 매물을 추가할 수 있는지 확인해 주세요.`}{" "}
                {isUnconfirmed ? null : (
                  // 응답을 받지 못한 뒤에는 같은 탭으로 나가면 입력이 사라지므로 아래 새 탭 확인 링크 하나만 둔다.
                  <Link
                    href="/coordinations"
                    className="font-semibold underline underline-offset-2"
                  >
                    기존 조율 보기
                  </Link>
                )}
              </FormNotice>
            ) : null}
          </section>
          <section className={CARD_CLASS}>
            <CandidatePicker
              selected={candidates}
              onToggle={toggle}
              max={MAX_CANDIDATES}
              error={errors.candidates}
              titleClassName={CARD_TITLE_CLASS}
            />
          </section>
          <section aria-labelledby="coordination-period-title" className={CARD_CLASS}>
            <h2 id="coordination-period-title" className="text-h3 font-semibold text-ink">
              방문 기간과 담당자
            </h2>
            <div className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2">
              <DateTimeField
                label="방문 가능 시작일"
                kind="date"
                value={start}
                min={today}
                max={maxEnd}
                onValueChange={setStart}
                error={errors.start}
              />
              <DateTimeField
                label="방문 가능 종료일"
                kind="date"
                value={end}
                min={start || today}
                max={maxEnd}
                onValueChange={setEnd}
                error={errors.end}
              />
            </div>
            <FormNotice>
              {`방문 가능 기간은 오늘부터 30일 안으로 정해 주세요. 종료일은 ${maxEnd}까지 고를 수 있습니다. ${CUSTOMER_LINK_EXPIRY_RULE}${startsSoon ? ` ${CUSTOMER_LINK_SHORT_EXPIRY_NOTICE}` : ""}`}
            </FormNotice>
            {isDeputy ? (
              <FormNotice>이 계정은 담당자를 바꿀 수 없어 본인이 담당자로 지정됩니다.</FormNotice>
            ) : (
              <MemberSelectField
                label="담당자"
                value={manager}
                options={memberOptions}
                onValueChange={setManager}
              />
            )}
          </section>
        </div>
        <aside
          aria-label="조율 만들기 전 확인"
          className="flex min-w-0 flex-col gap-4 min-[1200px]:sticky min-[1200px]:top-24"
        >
          <section aria-labelledby="coordination-submit-title" className={SIDE_CARD_CLASS}>
            <h2 id="coordination-submit-title" className="text-body font-bold text-ink">
              만들기 전 확인
            </h2>
            <dl className="flex flex-col gap-3">
              {checks.map(({ label, complete, text }) => (
                <div key={label} className="flex items-center justify-between gap-2">
                  <dt className="text-caption text-ink">{label}</dt>
                  <dd>
                    <Badge
                      tone={complete ? "green" : "amber"}
                      statusGroup={complete ? "success" : "warning"}
                    >
                      {text}
                    </Badge>
                  </dd>
                </div>
              ))}
            </dl>
            <div aria-hidden="true" className="h-px bg-line" />
            {formError ? <FormAlert>{formError}</FormAlert> : null}
            {isUnconfirmed ? (
              // 같은 화면에서 이동하면 고른 내용이 사라지므로, 저장되지 않았을 때 그대로 다시 저장할 수 있게 새 탭으로 연다.
              <>
                <Link
                  href="/coordinations"
                  onClick={() => setOpenedList(true)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-caption font-semibold underline underline-offset-2"
                >
                  목록에서 확인하기 (새 탭)
                </Link>
                {recheck.isError ? (
                  <>
                    <p role="status">
                      목록을 불러오지 못했습니다. 연결을 확인하고 다시 조회해 주세요.
                    </p>
                    <Button variant="outlined" onClick={() => recheck.mutate(unconfirmedCustomer)}>
                      목록 다시 조회
                    </Button>
                  </>
                ) : recheck.isSuccess ? (
                  <Button
                    variant="outlined"
                    disabled={!openedList || isReadOnly}
                    onClick={() => {
                      submitting.current = false;
                      setUnconfirmedCustomer(undefined);
                      setFormError(undefined);
                      recheck.reset();
                    }}
                  >
                    목록에서 저장되지 않은 것을 확인했습니다
                  </Button>
                ) : (
                  <p role="status">최근 조율 목록을 확인하고 있습니다.</p>
                )}
              </>
            ) : null}
            <Button
              size="form"
              fullWidth
              // 필수 항목이 빠져 있으면 실행할 수 있는 버튼처럼 보이지 않게 한다. 누르면 빠진 칸을 알려 준다.
              variant={missing.length > 0 ? "cancel" : "submit"}
              aria-describedby={missing.length > 0 ? "coordination-missing" : undefined}
              isLoading={mutation.isPending}
              disabled={isReadOnly || isUnconfirmed || mutation.isSuccess}
              onClick={submit}
              onKeyDown={blockHeldKeyRepeat}
            >
              조율 만들기
            </Button>
            {missing.length > 0 ? (
              <p id="coordination-missing" className="text-caption text-ink-2">
                필수 항목을 입력하면 만들 수 있습니다. 남은 항목: {missing.join(", ")}
              </p>
            ) : null}
            <ButtonLink href="/coordinations" variant="neutral" size="action" className="w-full">
              취소
            </ButtonLink>
          </section>
        </aside>
      </div>
    </div>
  );
}
