"use client";

import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { listMemberships } from "@/features/office/api/office.api";
import { ApiError } from "@/shared/api/api-error";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Button } from "@/shared/components/ui/button";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { SelectField } from "@/shared/components/ui/select-field";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { fetchImportPermission, setImportPermission } from "../api/import-permission";

const PAGE_SIZE = 25;

export function ImportPermissions() {
  const { role, context, isReadOnly } = useOfficeAccess();
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const officeId = context.officeId;
  const usable = role === "OWNER" && !!officeId && !isReadOnly;
  // 직원 권한 기능이 없는 서버는 404로 답한다. 눌러도 쓸 수 없는 단추를 대표에게 보이지 않는다.
  const support = useQuery({
    queryKey: ["import-permission", "support", officeId, readTabPrincipalEpoch("member")],
    queryFn: async ({ signal }) => {
      try {
        await fetchImportPermission("me", signal);
        return true;
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return false;
        throw error;
      }
    },
    enabled: usable,
    retry: false,
    gcTime: 0,
  });
  if (!usable || !officeId || support.isPending || support.data === false) return null;
  return (
    <section className="flex max-w-[640px] flex-col items-start gap-3">
      <Button
        variant="outlined"
        size="sm"
        disabled={saving}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        직원 가져오기 권한
      </Button>
      {expanded && (
        <StaffPicker key={officeId} officeId={officeId} saving={saving} setSaving={setSaving} />
      )}
    </section>
  );
}

function StaffPicker({
  officeId,
  saving,
  setSaving,
}: {
  officeId: number;
  saving: boolean;
  setSaving: (value: boolean) => void;
}) {
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState("");
  const roster = useQuery({
    queryKey: ["import-permission", "staff", officeId, page],
    queryFn: () => listMemberships({ status: "APPROVED", page, size: PAGE_SIZE }),
    gcTime: 0,
    retry: false,
  });
  function move(to: number) {
    setSelected("");
    setPage(to);
  }
  return (
    <div className="flex w-full flex-col gap-4 rounded-control border border-line p-5">
      <p className="text-caption text-ink-2">
        소속공인중개사 직원을 고르면 지금 가져오기가 허용되어 있는지 보여 줍니다. 대표가 직원마다
        허용하거나 회수할 수 있고, 회수한 직원은 다시 허용할 때까지 자료를 가져올 수 없습니다.
        중개보조원은 이 화면에서 자료를 가져올 수 없어 목록에 나오지 않습니다. 내보내기 권한은
        바뀌지 않습니다.
      </p>
      <QueryGate query={roster} loadingLabel="직원 목록을 확인하는 중입니다.">
        {(data) => {
          const candidates = data.items.filter(
            (row) =>
              row.role === "AGENT" &&
              row.status === "APPROVED" &&
              row.officeId === officeId &&
              Number.isSafeInteger(row.membershipId) &&
              row.membershipId > 0,
          );
          const member = candidates.find((row) => String(row.membershipId) === selected);
          return (
            <>
              {candidates.length ? (
                <SelectField
                  label="권한을 확인할 직원"
                  value={selected}
                  options={candidates.map((row) => ({
                    label: `${row.displayName} · 소속 번호 ${row.membershipId}`,
                    value: String(row.membershipId),
                  }))}
                  placeholder="직원 선택"
                  disabled={saving || roster.isError}
                  onValueChange={setSelected}
                />
              ) : (
                <p className="text-caption text-ink-2">
                  이 페이지에 권한을 설정할 수 있는 직원이 없습니다.
                </p>
              )}
              {data.totalElements > PAGE_SIZE && (
                <div className="flex items-center gap-3">
                  <Button
                    variant="outlined"
                    size="sm"
                    disabled={saving || page === 0}
                    onClick={() => move(page - 1)}
                  >
                    이전 직원
                  </Button>
                  <span>
                    {page + 1} / {Math.ceil(data.totalElements / PAGE_SIZE)}
                  </span>
                  <Button
                    variant="outlined"
                    size="sm"
                    disabled={saving || (page + 1) * PAGE_SIZE >= data.totalElements}
                    onClick={() => move(page + 1)}
                  >
                    다음 직원
                  </Button>
                </div>
              )}
              {member && (
                <ImportPermissionEditor
                  key={member.membershipId}
                  officeId={officeId}
                  member={member.membershipId}
                  name={member.displayName}
                  disabled={roster.isError || roster.isFetching}
                  saving={saving}
                  setSaving={setSaving}
                />
              )}
            </>
          );
        }}
      </QueryGate>
    </div>
  );
}

function ImportPermissionEditor({
  officeId,
  member,
  name,
  disabled,
  saving,
  setSaving,
}: {
  officeId: number;
  member: number;
  name: string;
  disabled: boolean;
  saving: boolean;
  setSaving: (value: boolean) => void;
}) {
  const [expected, setExpected] = useState<boolean>();
  const [message, setMessage] = useState<string>();
  const [uncertain, setUncertain] = useState(false);
  const posting = useRef(false);
  const permission = useQuery({
    queryKey: ["import-permission", "staff", officeId, member, "allowed"],
    queryFn: ({ signal }) => fetchImportPermission(member, signal),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: "always",
  });
  const current = permission.data?.allowed;
  const locked = disabled || permission.isFetching || permission.isError || uncertain;

  async function save() {
    if (posting.current || locked || expected === undefined || current !== expected) return;
    posting.current = true;
    const epoch = readTabPrincipalEpoch("member");
    setSaving(true);
    setMessage(undefined);
    try {
      const result = await setImportPermission(member, !expected);
      if (result.allowed !== !expected) throw new Error();
      if (epoch !== readTabPrincipalEpoch("member")) return;
      const fresh = await permission.refetch();
      if (!fresh.isSuccess || fresh.data.allowed !== result.allowed) throw new Error();
      setMessage(result.allowed ? "가져오기를 허용했습니다." : "가져오기 권한을 회수했습니다.");
    } catch (error) {
      if (error instanceof ApiError && error.status < 500 && error.status !== 408) {
        setMessage("권한을 변경하지 못했습니다. 직원 소속과 권한 상태를 다시 확인해 주세요.");
        if (epoch === readTabPrincipalEpoch("member")) await permission.refetch();
      } else {
        setUncertain(true);
      }
    } finally {
      posting.current = false;
      setExpected(undefined);
      setSaving(false);
    }
  }

  if (permission.isPending) return <p role="status">가져오기 권한을 확인하고 있습니다.</p>;
  if (
    permission.isError &&
    permission.error instanceof ApiError &&
    permission.error.status === 404
  ) {
    return (
      <FormNotice>
        직원 권한을 확인할 수 없어 가져오기를 허용할 수 없습니다. 대표가 직접 진행해 주세요.
      </FormNotice>
    );
  }
  if (uncertain || permission.isError) {
    return (
      <div className="flex flex-col items-start gap-3">
        <FormAlert>
          {uncertain
            ? "권한 변경 결과가 미확정입니다. 다시 변경하기 전에 현재 권한을 확인해 주세요."
            : "가져오기 권한을 확인하지 못했습니다."}
        </FormAlert>
        <Button
          variant="outlined"
          isLoading={permission.isFetching}
          onClick={async () => {
            const fresh = await permission.refetch({ cancelRefetch: false });
            if (fresh.isSuccess) {
              setUncertain(false);
              setMessage(undefined);
            }
          }}
        >
          현재 권한 확인
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-3">
      <p role="status" className="text-body text-ink">
        가져오기 권한 · {current ? "허용" : "허용 안 함"}
      </p>
      {message && <FormNotice>{message}</FormNotice>}
      <Button
        size="sm"
        variant="outlined"
        isLoading={saving}
        disabled={locked}
        onClick={() => setExpected(current)}
      >
        {current ? "가져오기 권한 회수" : "가져오기 허용"}
      </Button>
      <ConfirmDialog
        isOpen={expected !== undefined && (saving || (!locked && expected === current))}
        title={expected ? "가져오기 권한을 회수하시겠습니까?" : "가져오기를 허용하시겠습니까?"}
        message={`${name} 직원의 소속 번호 ${member}를 확인해 주세요. 내보내기 권한은 변경하지 않습니다.`}
        confirmLabel={expected ? "회수" : "허용"}
        guardConfirm
        isPending={saving}
        onCancel={() => setExpected(undefined)}
        onConfirm={() => void save()}
      />
    </div>
  );
}
