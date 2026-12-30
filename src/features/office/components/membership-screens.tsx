"use client";

import { MEMBERSHIP_NOTICE_COPY } from "../model/legal-copy";
import { AccountNotifications } from "./account-notifications";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import type { OfficeSearchItem, OfficeSearchResponse } from "@/lib/api/contracts/office.schema";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Button, ButtonLink } from "@/shared/components/ui/button";
import { ConfirmDialog, Modal } from "@/shared/components/ui/modal";
import { SelectableCard } from "@/shared/components/ui/selectable-card";
import { TextField } from "@/shared/components/ui/text-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import {
  acceptInvitation,
  cancelMembership,
  createMembership,
  searchOffices,
  startMembershipReapplication,
} from "../api/office.api";
import type { MembershipStatusWire } from "../api/office.api";
import {
  officeKeys,
  useMyMembership,
  useRefreshOfficeState,
  useRequesterName,
} from "../hooks/office-queries";
import { keywordLength, normalizeKeyword } from "../hooks/use-office-autocomplete";
import { ROLE_LABEL, labelOf } from "../model/labels";
import { describeOfficeError, describeRemaining, fieldErrorMap } from "../model/messages";
import {
  formatBusinessNumber,
  membershipAcceptBody,
  membershipRequestBody,
} from "../model/validation";
import {
  ButtonRow,
  FlowFrame,
  MutedNote,
  StatusBadge,
  TextLink,
} from "@/shared/components/feedback/page-parts";
import { ROSTER_NOTICE_COPY } from "@/shared/legal/notice-copy";
import { LegalNoticeBox } from "@/shared/legal-notices/legal-notice-box";
import { INVITE_ACCEPT_NOTICE, STAFF_REQUEST_NOTICE } from "@/shared/legal-notices/notices";
import { withLegalNotice } from "@/shared/legal-notices/confirmation-port";
import { useLegalNoticeGate } from "@/shared/legal-notices/use-legal-notice-gate";
import { cn } from "@/shared/lib/cn";
import { describeOfficeCandidate } from "../model/candidate";
import { OfficeSuggestField } from "./office-suggest-field";
import { OfficeRegionField } from "./office-region-field";
import { PickedOfficeCard } from "./picked-office-card";

const SELECTED_OFFICE_KEY = "sairo.office.join-target";
const SEARCH_PAGE_SIZE = 25;

/**
 * 참여 신청 화면으로 넘기는 사무소. `detail`은 지역·등록관청·마스킹한 번호처럼 공개해도 되는 구분 정보뿐이다.
 * 이전 서버가 주는 전체 주소·전체 개설등록번호는 저장하지 않는다.
 */
type SelectedOffice = { officeId: number; name: string; detail?: string };

function saveSelectedOffice(office: SelectedOffice) {
  try {
    window.sessionStorage.setItem(SELECTED_OFFICE_KEY, JSON.stringify(office));
  } catch {
    return;
  }
}

function subscribeNothing(): () => void {
  return () => undefined;
}

function readStoredOffice(): string | null {
  try {
    return window.sessionStorage.getItem(SELECTED_OFFICE_KEY);
  } catch {
    return null;
  }
}

function parseSelectedOffice(raw: string | null, officeId: number): SelectedOffice | null {
  try {
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SelectedOffice>;
    // 예전 버전이 저장한 주소(address)는 읽지 않는다.
    if (parsed.officeId === officeId && typeof parsed.name === "string") {
      return {
        officeId,
        name: parsed.name,
        ...(typeof parsed.detail === "string" ? { detail: parsed.detail } : {}),
      };
    }
  } catch {
    return null;
  }
  return null;
}

type SearchMode = "business" | "name";

/** 지역 없이 사무소명으로만 찾을 때 서버가 요구하는 최소 글자 수. */
const NAME_ONLY_MIN_LENGTH = 2;

type SubmittedSearch = { mode: SearchMode; businessNumber: string; name: string; region: string };

export function OfficeSearchScreen({ pricingNote }: { pricingNote?: ReactNode }) {
  const router = useRouter();
  const { context } = useOfficeAccess();
  const [mode, setMode] = useState<SearchMode>("business");
  const [businessNumber, setBusinessNumber] = useState("");
  const [name, setName] = useState("");
  const [region, setRegion] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [submitted, setSubmitted] = useState<SubmittedSearch | null>(null);
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<OfficeSearchItem | null>(null);

  const resultQuery = useQuery({
    queryKey: officeKeys.search(submitted, page),
    enabled: submitted !== null,
    queryFn: () =>
      searchOffices({
        ...(submitted?.mode === "business"
          ? { businessRegistrationNumber: submitted.businessNumber }
          : {
              name: submitted?.name,
              // 지역은 선택이다. 비어 있으면 조건으로 보내지 않는다.
              ...(submitted?.region ? { region: submitted.region } : {}),
            }),
        page,
        size: SEARCH_PAGE_SIZE,
      }),
  });

  /** 검색 조건(방식·이름·지역·번호)이 바뀌면 이전 결과와 고른 사무소를 함께 버려 이전 결과의 신청 버튼이 남지 않게 한다. */
  function invalidateSearch() {
    setPicked(null);
    setSubmitted(null);
    setPage(0);
  }

  function search() {
    const next: Record<string, string | undefined> = {};
    if (mode === "business") {
      if (businessNumber.replace(/\D/g, "").length !== 10) {
        next.businessNumber = "사업자등록번호 10자리를 입력해 주세요.";
      }
    } else {
      // 서버와 같은 기준(보이지 않는 제어 문자·연속 공백 정리)으로 이름과 지역이 비었는지, 몇 글자인지 센다.
      const trimmedName = normalizeKeyword(name);
      if (trimmedName === "") next.name = "사무소명을 입력해 주세요.";
      else if (
        normalizeKeyword(region) === "" &&
        keywordLength(trimmedName) < NAME_ONLY_MIN_LENGTH
      ) {
        // 서버는 지역 없이 찾을 때 사무소명 2자 이상을 요구한다. 지역이 있으면 1자도 된다.
        next.name = `지역 없이 찾으려면 사무소명을 ${NAME_ONLY_MIN_LENGTH}자 이상 입력해 주세요.`;
      }
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setPicked(null);
    setPage(0);
    // 서버는 이름·지역의 양끝만 정리하고 안쪽 공백은 그대로 비교하므로, 보내는 값은 안쪽 공백을 건드리지 않는다.
    // 보이지 않는 문자뿐인 지역은 지역이 없는 것으로 보고 보내지 않는다.
    setSubmitted({
      mode,
      businessNumber,
      name: name.trim(),
      region: normalizeKeyword(region) === "" ? "" : region.trim(),
    });
  }

  const isBlocked =
    (context.pendingMembershipId ?? null) !== null ||
    (context.pendingRegistrationId ?? null) !== null ||
    (context.officeId ?? null) !== null;

  const searchError = resultQuery.error ? fieldErrorMap(resultQuery.error) : {};

  return (
    <FlowFrame
      title={"기존에 등록된 사무소에 참여합니다.\n참여를 요청할 사무소의 정보를 입력해 주세요."}
    >
      <div className="flex flex-col gap-6">
        {pricingNote}
        <div
          role="radiogroup"
          aria-label="검색 방법"
          className="flex flex-wrap items-center justify-center gap-2"
        >
          {(
            [
              ["business", "사업자등록번호"],
              ["name", "사무소명과 지역"],
            ] as const
          ).map(([key, label]) => (
            <SelectableCard
              key={key}
              selectionRole="radio"
              isSelected={mode === key}
              onClick={() => {
                if (mode !== key) invalidateSearch();
                setMode(key);
              }}
              className={cn(
                "h-9 rounded-control px-3.5 text-caption",
                mode === key ? "font-semibold text-primary" : "text-ink-2",
              )}
            >
              {label}
            </SelectableCard>
          ))}
        </div>

        <form
          noValidate
          className="flex flex-col gap-10"
          onSubmit={(event) => {
            event.preventDefault();
            search();
          }}
        >
          {mode === "business" ? (
            <TextField
              label="사업자등록번호"
              kind="number"
              value={businessNumber}
              onValueChange={(next) => {
                setBusinessNumber(formatBusinessNumber(next));
                invalidateSearch();
                setErrors({});
              }}
              placeholder="000-00-00000"
              error={errors.businessNumber ?? searchError.businessRegistrationNumber}
            />
          ) : (
            <div className="flex flex-col gap-8">
              <OfficeSuggestField
                label="사무소명"
                value={name}
                onValueChange={(next) => {
                  setName(next);
                  invalidateSearch();
                  setErrors((current) => ({ ...current, name: undefined }));
                }}
                region={region}
                onSelect={(office) => {
                  setName(office.name);
                  setSubmitted(null);
                  setPicked(office);
                }}
                error={errors.name ?? searchError.name}
                placeholder="사무소명 일부를 입력하면 후보가 나타납니다."
                maxLength={100}
              />
              <OfficeRegionField
                mode="region"
                label="지역 (시·군·구)"
                value={region}
                onValueChange={(next) => {
                  setRegion(next);
                  invalidateSearch();
                  setErrors((current) => ({ ...current, region: undefined }));
                }}
                placeholder="종로구"
                hint={
                  region.trim() === ""
                    ? "지역은 선택입니다. 지역 없이 찾으면 같은 이름의 사무소가 많이 나올 수 있으니 시·군·구를 함께 입력하면 후보를 줄일 수 있습니다."
                    : "목록에서 고르거나 직접 입력할 수 있습니다."
                }
                error={errors.region ?? searchError.region}
                maxLength={50}
              />
            </div>
          )}
          <ButtonRow>
            <Button variant="cancel" onClick={() => router.push("/office/start")}>
              이전
            </Button>
            <Button type="submit" isLoading={resultQuery.isFetching}>
              검색
            </Button>
          </ButtonRow>
        </form>

        {isBlocked ? (
          <FormNotice>
            이미 소속되어 있거나 진행 중인 신청·참여 요청이 있어 새로 참여를 신청할 수 없습니다.
          </FormNotice>
        ) : null}

        {picked !== null ? (
          <PickedOfficeCard
            office={picked}
            isBlocked={isBlocked}
            onConfirm={() => {
              saveSelectedOffice({
                officeId: picked.officeId,
                name: picked.name,
                detail: describeOfficeCandidate(picked),
              });
              router.push(`/office/join/${picked.officeId}`);
            }}
            onReset={() => {
              invalidateSearch();
              setName("");
            }}
          />
        ) : submitted !== null ? (
          <SearchResults
            query={resultQuery}
            isBlocked={isBlocked}
            page={page}
            onPageChange={setPage}
            onSelect={(office) => {
              saveSelectedOffice(office);
              router.push(`/office/join/${office.officeId}`);
            }}
          />
        ) : null}
      </div>
    </FlowFrame>
  );
}

function SearchResults({
  query,
  isBlocked,
  page,
  onPageChange,
  onSelect,
}: {
  query: UseQueryResult<OfficeSearchResponse>;
  isBlocked: boolean;
  page: number;
  onPageChange: (page: number) => void;
  onSelect: (office: SelectedOffice) => void;
}) {
  if (query.isPending) {
    return (
      <p role="status" className="text-caption text-ink-2">
        사무소를 검색하는 중입니다.
      </p>
    );
  }
  if (query.isError) {
    const isValidation = Object.keys(fieldErrorMap(query.error)).length > 0;
    return (
      <div className="flex flex-col gap-3">
        <FormAlert>
          {isValidation
            ? "검색 조건을 확인해 주세요."
            : describeOfficeError(query.error, "검색하지 못했습니다. 다시 시도해 주세요.")}
        </FormAlert>
        {isValidation ? null : (
          <div>
            <Button variant="outlined" size="sm" onClick={() => void query.refetch()}>
              다시 시도
            </Button>
          </div>
        )}
      </div>
    );
  }
  const { items, totalElements } = query.data;
  if (items.length === 0) {
    return (
      <div
        role="status"
        className="flex flex-col items-center gap-4 rounded-control bg-surface px-4 py-6 text-center"
      >
        <p className="text-h4 font-medium text-ink">검색 결과가 없습니다.</p>
        <ButtonLink href="/office/register" variant="outlined">
          새 사무소 생성하기
        </ButtonLink>
      </div>
    );
  }
  const pageCount = Math.max(1, Math.ceil(totalElements / SEARCH_PAGE_SIZE));
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-3">
        {items.map((office) => (
          <li
            key={office.officeId}
            className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-line bg-white px-4 py-3"
          >
            <div className="min-w-0">
              <p className="text-body font-semibold text-ink">{office.name}</p>
              <p className="text-caption text-ink-2">{describeOfficeCandidate(office)}</p>
            </div>
            <Button
              size="sm"
              variant="outlined"
              disabled={isBlocked}
              onClick={() =>
                onSelect({
                  officeId: office.officeId,
                  name: office.name,
                  detail: describeOfficeCandidate(office),
                })
              }
              aria-label={`${office.name} 참여 신청`}
            >
              참여 신청
            </Button>
          </li>
        ))}
      </ul>
      {pageCount > 1 ? (
        <nav
          aria-label="검색 결과 페이지"
          className="flex items-center justify-center gap-3 text-caption"
        >
          <Button
            variant="ghost"
            size="sm"
            disabled={page <= 0}
            onClick={() => onPageChange(page - 1)}
          >
            이전
          </Button>
          <span aria-live="polite">
            {page + 1} / {pageCount}
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={page + 1 >= pageCount}
            onClick={() => onPageChange(page + 1)}
          >
            다음
          </Button>
        </nav>
      ) : null}
    </div>
  );
}

export function MembershipRequestForm({
  officeId,
  pricingNote,
}: {
  officeId: number;
  pricingNote?: ReactNode;
}) {
  const router = useRouter();
  const refresh = useRefreshOfficeState();
  const storedOffice = useSyncExternalStore(
    subscribeNothing,
    () => readStoredOffice(),
    () => null,
  );
  const office = useMemo(
    () => parseSelectedOffice(storedOffice, officeId),
    [storedOffice, officeId],
  );
  const [formError, setFormError] = useState<string>();
  const [completedId, setCompletedId] = useState<number | null>(null);
  const [completeError, setCompleteError] = useState<string>();
  // ③ 직원 계정 안내 확인. 참여 요청을 제출하기 전에 필요하다.
  const noticeGate = useLegalNoticeGate(STAFF_REQUEST_NOTICE);

  const mutation = useMutation({
    mutationFn: async () =>
      createMembership(
        officeId,
        withLegalNotice(membershipRequestBody(), noticeGate.requireConfirmation()),
      ),
    onSuccess: (result) => setCompletedId(result.membershipId),
    onError: (caught) => {
      noticeGate.onSubmitError(caught);
      setFormError(describeOfficeError(caught, "참여를 요청하지 못했습니다. 다시 시도해 주세요."));
    },
  });

  const requesterName = useRequesterName(completedId !== null);

  const cancelMutation = useMutation({
    mutationFn: () => cancelMembership(completedId ?? 0),
    onSuccess: async () => {
      await refresh();
      router.replace("/office/start");
    },
    onError: (caught) =>
      setCompleteError(describeOfficeError(caught, "철회하지 못했습니다. 다시 시도해 주세요.")),
  });

  async function finish() {
    await refresh();
    router.replace("/office/membership");
  }

  function submit() {
    if (!noticeGate.canProceed) return;
    setFormError(undefined);
    mutation.mutate();
  }

  return (
    <FlowFrame
      title={
        office
          ? `${office.name}에 참여를 요청하시겠습니까?`
          : "선택한 사무소에 참여를 요청하시겠습니까?"
      }
    >
      <form
        noValidate
        className="flex flex-col gap-8"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {office ? (
          <>
            <TextField
              label="사무소명"
              value={office.name}
              onValueChange={() => undefined}
              readOnly
            />
            {office.detail ? (
              <TextField
                label="지역·등록관청"
                value={office.detail}
                onValueChange={() => undefined}
                readOnly
              />
            ) : null}
          </>
        ) : null}
        <MutedNote>{MEMBERSHIP_NOTICE_COPY.join}</MutedNote>
        <LegalNoticeBox {...noticeGate.boxProps} />
        {pricingNote}
        {formError ? (
          <div className="flex flex-col gap-2">
            <FormAlert>{formError}</FormAlert>
            <TextLink href="/office/membership">참여 요청 상태 확인하기</TextLink>
          </div>
        ) : null}
        <ButtonRow>
          <Button variant="cancel" onClick={() => router.push("/office/join")}>
            이전
          </Button>
          <Button
            type="submit"
            isLoading={mutation.isPending}
            disabled={completedId !== null || !noticeGate.canProceed}
          >
            참여 요청
          </Button>
        </ButtonRow>
      </form>
      <Modal
        isOpen={completedId !== null}
        title={"사무소 참여 요청이 완료되었습니다.\n사무소에서 수락 시 참여가 가능합니다."}
        onClose={() => void finish()}
        footer={
          <>
            <Button
              variant="cancel"
              isLoading={cancelMutation.isPending}
              onClick={() => cancelMutation.mutate()}
            >
              요청 취소
            </Button>
            <Button onClick={() => void finish()}>확인</Button>
          </>
        }
      >
        <div className="flex flex-col gap-8">
          <TextField
            label="참여 요청한 사무소"
            value={office?.name ?? ""}
            onValueChange={() => undefined}
            readOnly
          />
          <TextField
            label="요청자 이름"
            value={requesterName.data ?? ""}
            onValueChange={() => undefined}
            readOnly
          />
          {completeError ? <FormAlert>{completeError}</FormAlert> : null}
        </div>
      </Modal>
    </FlowFrame>
  );
}

const MEMBERSHIP_HEADLINE = {
  PENDING: "대표의 승인을 기다리고 있습니다.",
  APPROVED: "사무소에 참여했습니다.",
  REJECTED: "참여 요청이 거절되었습니다.",
  REVOKED: "사무소 소속이 회수되었습니다.",
  CANCELLED: "참여 요청을 철회했습니다.",
  SUSPENDED: "사무소 접근이 정지되었습니다.",
  EXPIRED: "참여 요청 기한이 지났습니다.",
} as const;

export function MembershipStatusScreen() {
  const query = useMyMembership();
  return (
    <FlowFrame title="사무소 참여 요청 상태">
      <QueryGate query={query} loadingLabel="참여 요청 상태를 불러오는 중입니다.">
        {(membership) =>
          membership === null ? (
            <div className="flex flex-col items-start gap-6">
              <h2 className="text-h4 font-medium text-ink">
                진행 중인 참여 요청이나 초대가 없습니다.
              </h2>
              <Link
                href="/office/start"
                className="inline-flex h-12 w-[230px] max-w-full items-center justify-center rounded-control bg-primary px-10 text-body font-bold text-white transition-colors hover:bg-primary-hover active:bg-primary-pressed"
              >
                사무소 생성·참여
              </Link>
            </div>
          ) : (
            <MembershipStatusBody
              key={`${membership.membershipId}-${membership.version}`}
              membership={membership}
            />
          )
        }
      </QueryGate>
      <AccountNotifications />
    </FlowFrame>
  );
}

type MembershipStatus = MembershipStatusWire;

function MembershipStatusBody({ membership }: { membership: MembershipStatus }) {
  const router = useRouter();
  const refresh = useRefreshOfficeState();
  const [now] = useState(() => new Date());
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const isInvite = membership.requestSource === "INVITE";
  const isPending = membership.status === "PENDING";
  const expired =
    isPending && membership.expiresAt
      ? new Date(membership.expiresAt).getTime() <= now.getTime()
      : false;
  const needsAcceptance = isPending && isInvite && !membership.invitationAcceptedAt && !expired;
  const remaining = isPending ? describeRemaining(membership.expiresAt, now) : null;

  // 초대를 아직 수락하지 않았다면 철회가 아니라 거절이다.
  const isDecliningInvite = isInvite && !membership.invitationAcceptedAt;
  const cancelLabel = isDecliningInvite ? "초대 거절" : isInvite ? "참여 철회" : "요청 철회";
  const cancelMutation = useMutation({
    mutationFn: () => cancelMembership(membership.membershipId),
    onSuccess: async () => {
      setConfirmingCancel(false);
      setNotice(isDecliningInvite ? "초대를 거절했습니다." : "참여 요청을 철회했습니다.");
      await refresh();
    },
    onError: (caught) => {
      setConfirmingCancel(false);
      setError(describeOfficeError(caught, "철회하지 못했습니다. 다시 시도해 주세요."));
    },
  });

  const [isReapplying, setIsReapplying] = useState(false);

  const status = expired ? "EXPIRED" : membership.status;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge
          tone={
            status === "APPROVED"
              ? "green"
              : status === "PENDING"
                ? "blue"
                : status === "SUSPENDED"
                  ? "yellow"
                  : status === "CANCELLED" || status === "EXPIRED"
                    ? "gray"
                    : "red"
          }
          label={
            {
              PENDING: "승인 대기",
              APPROVED: "승인",
              REJECTED: "거절",
              REVOKED: "회수",
              CANCELLED: "취소",
              SUSPENDED: "접근 정지",
              EXPIRED: "만료",
            }[status]
          }
        />
        <p className="text-body font-semibold text-ink">{MEMBERSHIP_HEADLINE[status]}</p>
      </div>

      <div className="rounded-control bg-surface px-4 py-3">
        <p className="text-caption text-ink-2">
          {isInvite ? "대표가 보낸 초대" : "내가 보낸 참여 요청"}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <p className="text-body font-semibold text-ink">{membership.officeName}</p>
          <p className="text-caption text-ink-2">{labelOf(ROLE_LABEL, membership.role)}</p>
        </div>
      </div>

      {isPending && !expired ? (
        <div className="flex flex-col gap-1">
          {remaining ? (
            <p className="text-body text-ink">
              {isInvite && !membership.invitationAcceptedAt ? "초대 수락 기한" : "승인 기한"}:{" "}
              {remaining}
            </p>
          ) : null}
          <MutedNote>
            {isInvite
              ? "초대는 발급 또는 재발송 후 7일 안에만 수락할 수 있습니다."
              : "참여 요청은 요청 후 30일까지 유효합니다."}
          </MutedNote>
          {membership.expiresAt ? (
            <MutedNote>만료 시각 {formatSeoulDateTime(membership.expiresAt)}</MutedNote>
          ) : null}
        </div>
      ) : null}

      {isPending && !expired && isInvite && membership.invitationAcceptedAt ? (
        <FormNotice>
          초대를 수락했습니다. 대표가 승인하면 업무 화면을 사용할 수 있습니다.
        </FormNotice>
      ) : null}

      {status === "REJECTED" && membership.rejectionReason ? (
        <p className="text-body text-ink">거절 사유: {membership.rejectionReason}</p>
      ) : null}
      {status === "EXPIRED" ? (
        <MutedNote>
          기한이 지나 요청이 만료되었습니다. 새로 참여를 신청하거나 대표에게 다시 초대를 요청해
          주세요.
        </MutedNote>
      ) : null}

      {needsAcceptance ? (
        <InvitationAcceptForm membership={membership} onDone={() => void refresh()} />
      ) : null}

      {status === "REJECTED" && membership.resolved !== true && isReapplying ? (
        <ReapplicationForm
          membership={membership}
          onCancel={() => setIsReapplying(false)}
          onDone={() => {
            setIsReapplying(false);
            void refresh();
          }}
        />
      ) : null}

      {notice ? <FormNotice>{notice}</FormNotice> : null}
      {error ? <FormAlert>{error}</FormAlert> : null}

      <ButtonRow>
        {status === "APPROVED" ? (
          <Button onClick={() => router.push("/home")}>업무 시작</Button>
        ) : null}
        {status === "REJECTED" && membership.resolved !== true && !isReapplying ? (
          <Button onClick={() => setIsReapplying(true)}>재신청 시작</Button>
        ) : null}
        {status === "REJECTED" && membership.resolved === true ? (
          <Button onClick={() => router.push("/office/start")}>새로 시작</Button>
        ) : null}
        {status === "EXPIRED" || status === "CANCELLED" ? (
          <Button onClick={() => router.push("/office/start")}>새로 시작</Button>
        ) : null}
        {isPending && !expired ? (
          <Button variant="cancel" onClick={() => setConfirmingCancel(true)}>
            {cancelLabel}
          </Button>
        ) : null}
      </ButtonRow>
      <p className="text-center text-caption text-muted">
        <Link href="/access" className="hover:underline">
          접근 안내 보기
        </Link>
      </p>

      <ConfirmDialog
        isOpen={confirmingCancel}
        title={isDecliningInvite ? "초대를 거절하시겠습니까" : "참여 요청을 철회하시겠습니까"}
        message={
          isDecliningInvite
            ? "거절하면 초대가 닫힙니다. 다시 참여하려면 대표에게 새 초대를 요청해야 합니다."
            : "철회하면 대표에게 전달된 요청이 닫히고 새로 시작해야 합니다."
        }
        confirmLabel={isDecliningInvite ? "거절" : "철회"}
        isPending={cancelMutation.isPending}
        onConfirm={() => cancelMutation.mutate()}
        onCancel={() => setConfirmingCancel(false)}
      />
    </div>
  );
}

function ReapplicationForm({
  membership,
  onCancel,
  onDone,
}: {
  membership: MembershipStatus;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [formError, setFormError] = useState<string>();
  // ③ 재신청도 참여 요청이므로 같은 직원 계정 안내를 확인해야 한다.
  const noticeGate = useLegalNoticeGate(STAFF_REQUEST_NOTICE);

  const mutation = useMutation({
    mutationFn: async () =>
      startMembershipReapplication(
        membership.membershipId,
        withLegalNotice(membershipRequestBody(), noticeGate.requireConfirmation()),
      ),
    onSuccess: onDone,
    onError: (caught) => {
      noticeGate.onSubmitError(caught);
      setFormError(describeOfficeError(caught, "재신청하지 못했습니다. 다시 시도해 주세요."));
    },
  });

  function submit() {
    if (!noticeGate.canProceed) return;
    setFormError(undefined);
    mutation.mutate();
  }

  return (
    <form
      noValidate
      aria-label="재신청"
      className="flex flex-col gap-4 rounded-control border border-line p-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <p className="text-body font-semibold text-ink">재신청</p>
      <MutedNote>
        같은 사무소에 다시 참여를 요청합니다. 대표가 승인하면 참여할 수 있습니다.
      </MutedNote>
      <LegalNoticeBox {...noticeGate.boxProps} />
      {formError ? <FormAlert>{formError}</FormAlert> : null}
      <ButtonRow>
        <Button variant="cancel" onClick={onCancel}>
          취소
        </Button>
        <Button type="submit" isLoading={mutation.isPending} disabled={!noticeGate.canProceed}>
          재신청
        </Button>
      </ButtonRow>
    </form>
  );
}

function InvitationAcceptForm({
  membership,
  onDone,
}: {
  membership: MembershipStatus;
  onDone: () => void;
}) {
  const [formError, setFormError] = useState<string>();
  // ④ 직원 계정 안내 확인. 초대를 수락하기 전에 필요하다.
  const noticeGate = useLegalNoticeGate(INVITE_ACCEPT_NOTICE);

  const mutation = useMutation({
    mutationFn: async () =>
      acceptInvitation(
        membership.membershipId,
        withLegalNotice(membershipAcceptBody(), noticeGate.requireConfirmation()),
      ),
    onSuccess: onDone,
    onError: (caught) => {
      noticeGate.onSubmitError(caught);
      setFormError(describeOfficeError(caught, "초대를 수락하지 못했습니다. 다시 시도해 주세요."));
    },
  });

  function submit() {
    if (!noticeGate.canProceed) return;
    setFormError(undefined);
    mutation.mutate();
  }

  return (
    <form
      noValidate
      aria-label="초대 수락"
      className="flex flex-col gap-4 rounded-control border border-line p-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <p className="text-body font-semibold text-ink">초대 수락</p>
      <MutedNote>{ROSTER_NOTICE_COPY.acceptDisclosure}</MutedNote>
      <LegalNoticeBox {...noticeGate.boxProps} />
      {formError ? <FormAlert>{formError}</FormAlert> : null}
      <div>
        <Button type="submit" isLoading={mutation.isPending} disabled={!noticeGate.canProceed}>
          초대 수락
        </Button>
      </div>
    </form>
  );
}
