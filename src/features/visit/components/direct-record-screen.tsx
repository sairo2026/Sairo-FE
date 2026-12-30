"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { customerKeys } from "@/features/customer/hooks/customer-queries";
import { propertyKeys } from "@/features/property/hooks/property-queries";
import type { VisitOverlap } from "@/lib/api/contracts/visit.schema";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Breadcrumb } from "@/shared/components/ui/breadcrumb";
import { Button, ButtonLink } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { EntityMultiCombobox } from "@/shared/components/ui/entity-multi-combobox";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { Modal } from "@/shared/components/ui/modal";
import { useResumableWrite } from "@/shared/hooks/use-resumable-write";
import { withWriteReference } from "@/shared/lib/write-outcome";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { createDirectRecord, searchOwnProperties } from "../api/direct-record.api";
import type { DirectRecordRequest } from "../api/direct-record.api";
import { invalidateVisitSchedule, useCoordinationList } from "../hooks/visit-queries";
import {
  describeOverlapKinds,
  DIRECT_RECORD_COPY,
  DIRECT_RECORD_MAX_CUSTOMERS,
  DIRECT_RECORD_MAX_VISITS,
  readOverlaps,
  readVisitTime,
} from "../model/direct-record";
import type { VisitDraft, VisitTimeErrors } from "../model/direct-record";
import { describeVisitError } from "../model/messages";
import { formatVisitRange, todayKst } from "../model/time";
import { DirectRecordCustomers } from "./direct-record-customers";
import type { PickedCustomer } from "./pickers";

type OwnProperty = Awaited<ReturnType<typeof searchOwnProperties>>["items"][number];
type Conflict = { body: DirectRecordRequest; overlaps: VisitOverlap[] };

const CARD_CLASS =
  "flex min-w-0 flex-col gap-5 rounded-card-flat border border-line bg-white p-4 sm:p-6";
const DAY_MS = 86_400_000;

function OverlapDialog({
  conflict,
  isSending,
  onConfirm,
  onClose,
}: {
  conflict: Conflict;
  isSending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      isOpen
      size="form"
      title="같은 시간에 확정된 방문이 있습니다"
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" disabled={isSending} onClick={onClose}>
            돌아가기
          </Button>
          <Button isLoading={isSending} onClick={onConfirm}>
            확인했고 기록하기
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p>
          아직 기록하지 않았습니다. 예약했던 방문을 다녀온 것이면 새로 기록하지 말고 그 예약에
          결과를 적어 주세요.
        </p>
        <ul aria-label="겹치는 방문" className="flex flex-col gap-3">
          {conflict.overlaps.map((overlap, index) => (
            <li
              key={`${overlap.coordinationId ?? "hidden"}-${overlap.startAt}-${index}`}
              className="flex flex-col gap-1 border-b border-line pb-3"
            >
              <span className="font-semibold text-ink">
                {formatVisitRange(overlap.startAt, overlap.endAt, true)}
              </span>
              <span>{describeOverlapKinds(overlap.kinds)}과 겹칩니다.</span>
              {overlap.coordinationId ? (
                <Link
                  href={`/coordinations/${overlap.coordinationId}`}
                  className="font-semibold text-primary clickable-link"
                >
                  예약한 방문에 결과 적기
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}

function DirectRecordForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const members = useAssignableMembers();
  const [visits, setVisits] = useState<VisitDraft[]>([]);
  const [customers, setCustomers] = useState<PickedCustomer[]>([]);
  const [manager, setManager] = useState("");
  const [timeErrors, setTimeErrors] = useState<Record<number, VisitTimeErrors>>({});
  const [propertyError, setPropertyError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [conflict, setConflict] = useState<Conflict | null>(null);
  // 기록한 뒤 상세 화면으로 옮겨 가는 동안에도 잠가 둔다. 직접 기록은 지울 수 없어 한 번 더 보내면 안 된다.
  const [savedId, setSavedId] = useState<number | null>(null);
  const [today] = useState(() => todayKst());
  const [yesterday] = useState(() => todayKst(new Date(Date.now() - DAY_MS)));

  const write = useResumableWrite({
    send: async (body: DirectRecordRequest, key, signal) => {
      try {
        return await createDirectRecord(body, key, signal);
      } catch (error) {
        const overlaps = readOverlaps(error);
        if (overlaps && !signal.aborted) setConflict({ body, overlaps });
        throw error;
      }
    },
    onSaved: (saved) => {
      setSavedId(saved.coordinationId);
      setConflict(null);
      void invalidateVisitSchedule(queryClient);
      void queryClient.invalidateQueries({ queryKey: propertyKeys.all });
      void queryClient.invalidateQueries({ queryKey: customerKeys.all });
      router.push(`/coordinations/${saved.coordinationId}`);
    },
    onFailed: (error, isUnknown) => {
      if (isUnknown) {
        setConflict(null);
        setFormError(
          withWriteReference(
            "기록되었는지 확인하지 못했습니다. 아래 단추로 같은 내용의 결과를 확인해 주세요. 두 번 기록되지 않습니다.",
            error,
          ),
        );
      } else if (readOverlaps(error) === null) {
        setConflict(null);
        setFormError(describeVisitError(error, "방문을 기록하지 못했습니다. 다시 시도해 주세요."));
      }
    },
    onSessionChange: () => {
      setVisits([]);
      setCustomers([]);
      setManager("");
      setSavedId(null);
      setConflict(null);
      setFormError(undefined);
    },
  });
  const isSaved = savedId !== null;
  const isLocked = isReadOnly || write.isSending || write.isUnknown || isSaved;

  function toggle(item: OwnProperty) {
    setPropertyError(undefined);
    setVisits((current) =>
      current.some((visit) => visit.propertyId === item.propertyId)
        ? current.filter((visit) => visit.propertyId !== item.propertyId)
        : [
            ...current,
            {
              propertyId: item.propertyId,
              name: item.name,
              address: item.address ?? "",
              date: today,
              start: "",
              end: "",
            },
          ],
    );
  }

  function edit(propertyId: number, partial: Partial<VisitDraft>) {
    setVisits((current) =>
      current.map((visit) => (visit.propertyId === propertyId ? { ...visit, ...partial } : visit)),
    );
    setTimeErrors((current) => ({ ...current, [propertyId]: {} }));
  }

  function submit() {
    if (isLocked) return;
    setFormError(undefined);
    if (visits.length === 0) {
      setPropertyError("방문한 매물을 1개 이상 선택해 주세요.");
      return;
    }
    const now = Date.now();
    const errors: Record<number, VisitTimeErrors> = {};
    const body: DirectRecordRequest = {
      visits: [],
      customerIds: customers.map((item) => item.customerId),
      managerMembershipId: manager === "" ? null : Number(manager),
      acknowledgeOverlaps: false,
    };
    for (const visit of visits) {
      const time = readVisitTime(visit, now);
      if ("errors" in time) errors[visit.propertyId] = time.errors;
      else body.visits.push({ propertyId: visit.propertyId, ...time });
    }
    setTimeErrors(errors);
    if (body.visits.length < visits.length) return;
    write.submit(body);
  }

  return (
    <form
      noValidate
      className="flex min-w-0 max-w-3xl flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <header className="flex flex-col gap-2">
        <Breadcrumb
          items={[{ label: "방문 조율", href: "/coordinations" }, { label: "다녀온 방문 기록" }]}
        />
        <h1 className="text-h1 font-bold text-ink">다녀온 방문 기록</h1>
        <p className="text-caption text-ink-2">
          약속 없이 바로 보여 준 방문을 남깁니다. 지금부터 24시간 안에 시작한 방문만 기록할 수
          있습니다.
        </p>
      </header>
      <FormNotice>
        {DIRECT_RECORD_COPY.title}으로 남습니다. {DIRECT_RECORD_COPY.unverified} 기록한 뒤에는
        취소하거나 삭제할 수 없고 방문 결과만 고칠 수 있습니다.
      </FormNotice>
      {isReadOnly ? <FormNotice>읽기만 가능한 상태라 방문을 기록할 수 없습니다.</FormNotice> : null}
      <section aria-labelledby="direct-record-properties" className={CARD_CLASS}>
        <h2 id="direct-record-properties" className="text-h3 font-semibold text-ink">
          방문한 매물과 시각
        </h2>
        <EntityMultiCombobox<OwnProperty>
          label="매물 검색"
          noun="매물"
          placeholder="매물 이름을 입력해 주세요."
          hint="두 글자 이상 입력하면 우리 사무소의 거래 중 매물을 찾습니다. 다른 사무소 매물은 조율 만들기로 신청해 주세요."
          selectedListLabel="방문한 매물"
          disabled={isLocked}
          selected={visits.map((visit) => ({
            id: String(visit.propertyId),
            label: visit.name,
            description: visit.address,
          }))}
          removeLabel={(item) => `${item.label} 선택 해제`}
          search={searchOwnProperties}
          toOption={(item) => {
            const selected = visits.some((visit) => visit.propertyId === item.propertyId);
            return {
              id: String(item.propertyId),
              label: item.name,
              description: item.address ?? undefined,
              selected,
              disabled: !selected && visits.length >= DIRECT_RECORD_MAX_VISITS,
            };
          }}
          onToggle={toggle}
          onRemove={(id) =>
            setVisits((current) => current.filter((visit) => String(visit.propertyId) !== id))
          }
          listNotice={
            visits.length >= DIRECT_RECORD_MAX_VISITS
              ? `매물은 ${DIRECT_RECORD_MAX_VISITS}개까지 고를 수 있습니다.`
              : undefined
          }
          error={propertyError}
        />
        {visits.map((visit) => (
          <fieldset
            key={visit.propertyId}
            className="grid min-w-0 grid-cols-1 gap-4 border-t border-line pt-4 sm:grid-cols-3"
          >
            <legend className="float-left w-full pb-1 text-body font-semibold text-ink sm:col-span-3">
              {visit.name}
            </legend>
            <DateTimeField
              label="방문 날짜"
              kind="date"
              value={visit.date}
              min={yesterday}
              max={today}
              disabled={isLocked}
              onValueChange={(date) => edit(visit.propertyId, { date })}
            />
            <DateTimeField
              label="시작 시각"
              kind="time"
              value={visit.start}
              disabled={isLocked}
              error={timeErrors[visit.propertyId]?.start}
              onValueChange={(start) => edit(visit.propertyId, { start })}
            />
            <DateTimeField
              label="끝난 시각 (선택)"
              kind="time"
              value={visit.end}
              disabled={isLocked}
              error={timeErrors[visit.propertyId]?.end}
              onValueChange={(end) => edit(visit.propertyId, { end })}
            />
          </fieldset>
        ))}
        {visits.length > 0 ? (
          <p className="text-caption text-ink-2">
            끝난 시각을 비워 두면 시작 시각에서 30분 뒤로 저장합니다.
          </p>
        ) : null}
      </section>
      <section aria-labelledby="direct-record-customers" className={CARD_CLASS}>
        <h2 id="direct-record-customers" className="text-h3 font-semibold text-ink">
          함께 방문한 고객 (선택)
        </h2>
        <p className="text-caption text-ink-2">
          고객을 아직 등록하지 않았으면 비워 두고 나중에 연결할 수 있습니다. 첫 번째로 고른 고객이
          대표 고객이 되며 저장한 뒤에는 바꿀 수 없습니다.
        </p>
        <DirectRecordCustomers
          picked={customers}
          max={DIRECT_RECORD_MAX_CUSTOMERS}
          disabled={isLocked}
          onChange={setCustomers}
        />
      </section>
      <section aria-labelledby="direct-record-manager" className={CARD_CLASS}>
        <h2 id="direct-record-manager" className="text-h3 font-semibold text-ink">
          담당자
        </h2>
        <MemberSelectField
          label="방문을 안내한 담당자"
          value={manager}
          disabled={isLocked}
          options={[
            { value: "", label: "나 (기본값)" },
            ...(members.data ?? []).map((item) => ({
              value: String(item.membershipId),
              label: item.displayName,
            })),
          ]}
          onValueChange={setManager}
        />
      </section>
      {formError ? <FormAlert>{formError}</FormAlert> : null}
      {isSaved ? (
        <FormNotice>
          방문을 기록했습니다. 화면이 바뀌지 않으면{" "}
          <Link
            href={`/coordinations/${savedId}`}
            className="font-semibold text-primary clickable-link"
          >
            기록한 방문 보기
          </Link>
          를 눌러 주세요.
        </FormNotice>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {write.isUnknown ? (
          <Button isLoading={write.isSending} onClick={write.recheck}>
            기록 결과 확인
          </Button>
        ) : (
          <Button
            type="submit"
            guardDoubleClick
            disabled={isReadOnly || isSaved}
            isLoading={write.isSending && conflict === null}
          >
            방문 기록하기
          </Button>
        )}
        <ButtonLink href="/coordinations">방문 조율 목록</ButtonLink>
      </div>
      {conflict ? (
        <OverlapDialog
          conflict={conflict}
          isSending={write.isSending}
          onClose={() => {
            if (!write.isSending) setConflict(null);
          }}
          onConfirm={() => write.submit({ ...conflict.body, acknowledgeOverlaps: true })}
        />
      ) : null}
    </form>
  );
}

/** 다녀온 방문을 직접 남기는 화면. 서버가 이 기능을 제공할 때만 연다. */
export function DirectRecordScreen() {
  const { role } = useOfficeAccess();
  const isAllowed = role === "OWNER" || role === "AGENT";
  const query = useCoordinationList({ page: 0, size: 25 }, isAllowed);
  if (!isAllowed) return <ErrorScreen kind="forbidden" />;
  if (query.data === undefined) {
    return query.isError ? (
      <ErrorScreen
        kind={toErrorScreenKind(query.error)}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    ) : (
      <PageSkeleton label="방문을 기록할 수 있는지 확인하는 중입니다." />
    );
  }
  if (query.data.directRecordEnabled !== true) return <ErrorScreen kind="not-found" />;
  return <DirectRecordForm />;
}
