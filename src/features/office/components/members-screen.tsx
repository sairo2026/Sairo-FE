"use client";

import { ROSTER_NOTICE_COPY } from "@/shared/legal/notice-copy";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { UserSeatCapacity } from "@/features/billing/components/user-seat-capacity";
import { useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useWorkFeature } from "@/shared/session/work-features";
import type { EmploymentRosterListResponse } from "@/lib/api/contracts/office.schema";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { CreateButton } from "@/shared/components/ui/create-link";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { DataTable } from "@/shared/components/ui/data-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { Modal } from "@/shared/components/ui/modal";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SelectField } from "@/shared/components/ui/select-field";
import { Tabs } from "@/shared/components/ui/tabs";
import { TextField } from "@/shared/components/ui/text-field";
import { formatSeoulDate } from "@/shared/lib/format";
import { MEMBERSHIP_NOTICE_COPY } from "../model/legal-copy";
import { SUBPROCESSING_COPY, SUBPROCESSING_PATH } from "@/features/subprocessing/model/copy";
import { useOfficeAuthority } from "../hooks/use-co-owners";
import { AuthorityCheckNotice } from "./authority-check";
import { CoOwnersCard } from "./co-owners-card";
import { createRosterItem, updateRosterItem } from "../api/office.api";
import type { OfficeMembershipListWire } from "../api/office.api";
import { officeKeys, useMemberships, useRoster } from "../hooks/office-queries";
import {
  CONFIRMATION_SOURCE_LABEL,
  MEMBERSHIP_STATUS_LABEL,
  MEMBERSHIP_STATUS_TONE,
  ROSTER_LEGAL_STATUS_LABEL,
  ROLE_LABEL,
  labelOf,
} from "../model/labels";
import { describeOfficeError, fieldErrorMap } from "../model/messages";
import { validateRoster } from "../model/validation";
import { DELEGATIONS_PATH } from "../model/work-transfer";
import type { RosterField } from "../model/validation";
import { MutedNote } from "@/shared/components/feedback/page-parts";

function billableLabel(value: boolean | null | undefined): string {
  if (value === null || value === undefined) return "-";
  return value ? "대상" : "아님";
}

function useTableState() {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<PageSize>(25);
  return {
    page,
    size,
    setPage,
    setSize: (next: PageSize) => {
      setSize(next);
      setPage(1);
    },
  };
}

function MemberListTab({ status, isOwner }: { status?: "SUSPENDED"; isOwner: boolean }) {
  const table = useTableState();
  const query = useMemberships({ status, page: table.page - 1, size: table.size });
  const base = [
    {
      key: "name",
      header: "이름",
      render: (row: MemberRow) =>
        isOwner ? (
          <Link
            href={`/members/${row.membershipId}`}
            aria-label={`${row.displayName} 상세`}
            className="font-semibold text-ink hover:text-primary hover:underline"
          >
            {row.displayName}
          </Link>
        ) : (
          row.displayName
        ),
    },
    { key: "role", header: "역할", render: (row: MemberRow) => labelOf(ROLE_LABEL, row.role) },
  ];
  const ownerColumns = [
    {
      key: "status",
      header: "접근 상태",
      render: (row: MemberRow) => (
        <Badge tone={MEMBERSHIP_STATUS_TONE[row.status]}>
          {row.status === "APPROVED" ? "정상" : MEMBERSHIP_STATUS_LABEL[row.status]}
        </Badge>
      ),
    },
    {
      key: "billable",
      header: "과금 대상",
      render: (row: MemberRow) => billableLabel(row.billable),
    },
  ];
  return (
    <DataTable
      caption={status === "SUSPENDED" ? "접근 정지 구성원 목록" : "구성원 목록"}
      columns={isOwner ? [...base, ...ownerColumns] : base}
      rows={query.data?.items ?? []}
      getRowId={(row) => String(row.membershipId)}
      getRowHref={isOwner ? (row) => `/members/${row.membershipId}` : undefined}
      totalCount={query.data?.totalElements ?? 0}
      page={table.page}
      pageSize={table.size}
      onPageChange={table.setPage}
      onPageSizeChange={table.setSize}
      isLoading={query.isPending}
      errorMessage={query.isError ? "구성원 목록을 불러오지 못했습니다." : undefined}
      onRetry={() => void query.refetch()}
      emptyMessage={
        status === "SUSPENDED" ? "접근이 정지된 구성원이 없습니다." : "구성원이 없습니다."
      }
    />
  );
}

type MemberRow = OfficeMembershipListWire["items"][number];
type RosterRow = EmploymentRosterListResponse["items"][number];

function RosterCreateDialog({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [personName, setPersonName] = useState("");
  const [legalQualification, setLegalQualification] = useState("");
  const [employmentStartDate, setEmploymentStartDate] = useState("");
  const [confirmationSource, setConfirmationSource] = useState("");
  const [errors, setErrors] = useState<Partial<Record<RosterField, string>>>({});
  const [formError, setFormError] = useState<string>();

  const mutation = useMutation({
    mutationFn: () =>
      createRosterItem({
        personName: personName.trim(),
        legalQualification: legalQualification as "AGENT" | "DEPUTY",
        employmentStartDate,
        confirmationSource: confirmationSource as "REGISTRATION_DOC" | "MANUAL_ENTRY",
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: officeKeys.roster });
      reset();
      onClose();
    },
    onError: (caught) => {
      setErrors(fieldErrorMap(caught));
      setFormError(
        describeOfficeError(caught, "고용명부에 추가하지 못했습니다. 다시 시도해 주세요."),
      );
    },
  });

  function reset() {
    setPersonName("");
    setLegalQualification("");
    setEmploymentStartDate("");
    setConfirmationSource("");
    setErrors({});
    setFormError(undefined);
  }

  function submit() {
    setFormError(undefined);
    const problems = validateRoster({
      personName,
      legalQualification,
      employmentStartDate,
      confirmationSource,
    });
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    mutation.mutate();
  }

  return (
    <Modal
      isOpen={isOpen}
      title="고용명부 항목 추가"
      onClose={() => {
        reset();
        onClose();
      }}
      footer={
        <>
          <Button
            variant="cancel"
            disabled={mutation.isPending}
            onClick={() => {
              reset();
              onClose();
            }}
          >
            취소
          </Button>
          <Button isLoading={mutation.isPending} onClick={submit}>
            추가
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          label="이름"
          value={personName}
          onValueChange={(next) => {
            setPersonName(next);
            setErrors((current) => ({ ...current, personName: undefined }));
          }}
          error={errors.personName}
          maxLength={50}
        />
        <SelectField
          label="법적 신분"
          value={legalQualification}
          placeholder="선택해 주세요"
          options={[
            { value: "AGENT", label: ROSTER_LEGAL_STATUS_LABEL.AGENT },
            { value: "DEPUTY", label: ROSTER_LEGAL_STATUS_LABEL.DEPUTY },
          ]}
          onValueChange={(next) => {
            setLegalQualification(next);
            setErrors((current) => ({ ...current, legalQualification: undefined }));
          }}
          error={errors.legalQualification}
        />
        <label className="flex flex-col gap-2 text-caption font-semibold text-ink">
          업무개시일
          <input
            type="date"
            value={employmentStartDate}
            onChange={(event) => {
              setEmploymentStartDate(event.target.value);
              setErrors((current) => ({ ...current, employmentStartDate: undefined }));
            }}
            aria-invalid={errors.employmentStartDate ? true : undefined}
            className="h-14 rounded-control border border-line bg-surface px-4 text-body font-medium text-ink"
          />
          {errors.employmentStartDate ? (
            <span role="alert" className="text-caption font-normal text-danger">
              {errors.employmentStartDate}
            </span>
          ) : null}
        </label>
        <SelectField
          label="확인 출처"
          value={confirmationSource}
          placeholder="선택해 주세요"
          options={Object.entries(CONFIRMATION_SOURCE_LABEL).map(([value, label]) => ({
            value,
            label,
          }))}
          onValueChange={(next) => {
            setConfirmationSource(next);
            setErrors((current) => ({ ...current, confirmationSource: undefined }));
          }}
          error={errors.confirmationSource}
        />
        {formError ? <FormAlert>{formError}</FormAlert> : null}
      </div>
    </Modal>
  );
}

function RosterEndDialog({ row, onClose }: { row: RosterRow | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [endDate, setEndDate] = useState("");
  const [error, setError] = useState<string>();
  const [warning, setWarning] = useState<string>();

  const mutation = useMutation({
    mutationFn: () => {
      if (!row) throw new Error("대상이 없습니다.");
      return updateRosterItem(
        row.rosterId,
        { employmentEndDate: endDate === "" ? null : endDate },
        row.version,
      );
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: officeKeys.roster });
      if (result.warning === "DEPUTY_QUOTA_EXCEEDED") {
        setWarning("저장했습니다. 방문 업무가 제한될 수 있습니다. 고객지원에 문의해 주세요.");
        return;
      }
      onClose();
    },
    onError: async (caught) => {
      await queryClient.invalidateQueries({ queryKey: officeKeys.roster });
      setError(
        describeOfficeError(caught, "고용종료일을 저장하지 못했습니다. 다시 시도해 주세요."),
      );
    },
  });

  return (
    <Modal
      isOpen={row !== null}
      title="고용종료일 수정"
      onClose={onClose}
      footer={
        warning ? (
          <Button onClick={onClose}>확인</Button>
        ) : (
          <>
            <Button variant="cancel" disabled={mutation.isPending} onClick={onClose}>
              취소
            </Button>
            <Button
              isLoading={mutation.isPending}
              onClick={() => {
                setError(undefined);
                mutation.mutate();
              }}
            >
              저장
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-ink">{row?.personName}</p>
        {warning ? (
          <FormAlert>{warning}</FormAlert>
        ) : (
          <>
            <label className="flex flex-col gap-2 text-caption font-semibold text-ink">
              고용종료일
              <input
                type="date"
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
                className="h-14 rounded-control border border-line bg-surface px-4 text-body font-medium text-ink"
              />
            </label>
            <MutedNote>비워서 저장하면 고용종료일이 없어집니다.</MutedNote>
          </>
        )}
        {error ? <FormAlert>{error}</FormAlert> : null}
      </div>
    </Modal>
  );
}

function RosterTab() {
  const table = useTableState();
  const query = useRoster(table.page - 1, table.size);
  const [isAdding, setIsAdding] = useState(false);
  const [editing, setEditing] = useState<RosterRow | null>(null);
  const { isReadOnly } = useOfficeAccess();

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FormNotice>
          {`고용명부는 대표가 소속공인중개사로 확인한 직원의 고용 기록이며 방문 중개보조원 고지 감독 확인에 필요합니다. 명부에 없는 직원은 이 기록으로 확인되지 않습니다. ${ROSTER_NOTICE_COPY.roster} 이 표는 계정 역할(대표·직원)과 별개인 법적 신분 기록이며, 대표만 입력·확인합니다.`}
        </FormNotice>
      </div>
      {!isReadOnly ? (
        <div>
          <CreateButton onClick={() => setIsAdding(true)}>항목 추가</CreateButton>
        </div>
      ) : null}
      <DataTable
        caption="고용명부"
        columns={[
          { key: "name", header: "이름", render: (row) => row.personName },
          {
            key: "qualification",
            header: "법적 신분",
            render: (row) => labelOf(ROSTER_LEGAL_STATUS_LABEL, row.legalQualification),
          },
          {
            key: "start",
            header: "업무개시일",
            render: (row) => formatSeoulDate(row.employmentStartDate),
          },
          {
            key: "end",
            header: "고용종료일",
            render: (row) => (row.employmentEndDate ? formatSeoulDate(row.employmentEndDate) : "-"),
          },
          {
            key: "source",
            header: "확인 출처",
            render: (row) => labelOf(CONFIRMATION_SOURCE_LABEL, row.confirmationSource),
          },
          { key: "account", header: "계정", render: (row) => (row.membershipId ? "있음" : "없음") },
          {
            key: "edit",
            header: "관리",
            render: (row) =>
              isReadOnly ? null : (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`${row.personName} 고용종료일 수정`}
                  onClick={() => setEditing(row)}
                >
                  종료일 수정
                </Button>
              ),
          },
        ]}
        rows={query.data?.items ?? []}
        getRowId={(row) => String(row.rosterId)}
        totalCount={query.data?.totalElements ?? 0}
        page={table.page}
        pageSize={table.size}
        onPageChange={table.setPage}
        onPageSizeChange={table.setSize}
        isLoading={query.isPending}
        errorMessage={query.isError ? "고용명부를 불러오지 못했습니다." : undefined}
        onRetry={() => void query.refetch()}
        emptyMessage="고용명부에 등록된 항목이 없습니다."
      />
      <RosterCreateDialog isOpen={isAdding} onClose={() => setIsAdding(false)} />
      <RosterEndDialog
        key={editing?.rosterId ?? "none"}
        row={editing}
        onClose={() => setEditing(null)}
      />
    </div>
  );
}

export function MembersScreen() {
  const { role, isReadOnly } = useOfficeAccess();
  const isOwner = role === "OWNER";
  // 대표가 구성원 관리를 맡긴 직원도 같은 관리 화면을 쓴다. 정원과 공동 대표 지정은 대표에게만 보인다.
  const { canManageStaff, canConsent, check } = useOfficeAuthority();
  const [tab, setTab] = useState("members");
  const hasDelegations = useWorkFeature("handoverPreview").status === "on";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="구성원"
        description={
          canManageStaff
            ? "사무소에 속한 구성원과 고용명부를 관리합니다."
            : "사무소에 속한 구성원의 이름과 역할을 확인합니다."
        }
        actions={
          isOwner ? (
            <div className="flex flex-wrap gap-2">
              <SecondaryLink href="/members/requests">참여 요청·초대</SecondaryLink>
              {hasDelegations ? (
                <SecondaryLink href={DELEGATIONS_PATH}>휴가 위임</SecondaryLink>
              ) : null}
              <SecondaryLink href="/members/owner-transfer">대표 이전</SecondaryLink>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {canManageStaff ? (
                <SecondaryLink href="/members/requests">참여 요청·초대</SecondaryLink>
              ) : null}
              {canConsent ? (
                <SecondaryLink href={SUBPROCESSING_PATH}>{SUBPROCESSING_COPY.title}</SecondaryLink>
              ) : null}
              <SecondaryLink href="/members/owner-transfer">대표 이전 확인</SecondaryLink>
            </div>
          )
        }
      />
      {check ? <AuthorityCheckNotice check={check} /> : null}
      {canManageStaff ? (
        <>
          <FormNotice>
            {`${MEMBERSHIP_NOTICE_COPY.ownerResponsibility} ${MEMBERSHIP_NOTICE_COPY.withdrawnMember}`}
          </FormNotice>
          {isOwner ? <UserSeatCapacity /> : null}
          {isOwner ? <CoOwnersCard isReadOnly={isReadOnly} /> : null}
          <Tabs
            label="구성원 보기"
            activeKey={tab}
            onActiveKeyChange={setTab}
            items={[
              { key: "members", label: "구성원", panel: <MemberListTab isOwner /> },
              { key: "roster", label: "고용명부", panel: <RosterTab /> },
              {
                key: "suspended",
                label: "접근 정지",
                panel: <MemberListTab status="SUSPENDED" isOwner />,
              },
            ]}
          />
        </>
      ) : (
        <MemberListTab isOwner={false} />
      )}
      {canManageStaff ? null : (
        <FormNotice>접근 상태 같은 자세한 정보는 대표만 볼 수 있습니다.</FormNotice>
      )}
    </div>
  );
}
