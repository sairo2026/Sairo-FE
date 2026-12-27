"use client";

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { apiFetch, ApiError, withQuery } from "@/shared/api/client";
import { useLaunchAvailability } from "@/shared/components/feedback/launch-availability";
import { Button } from "@/shared/components/ui/button";
import { useAllApprovedMemberships } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";

type Target = { targetType: "CUSTOMER" | "PROPERTY" | "TASK"; targetId: number };
const member = z.object({ membershipId: z.number().int().positive(), name: z.string() });
const members = z
  .array(member)
  .refine((list) => new Set(list.map((m) => m.membershipId)).size === list.length);
type Member = z.infer<typeof member>;

export function sameIds(left: number[], right: number[]) {
  return (
    left.length === right.length &&
    new Set(left).size === left.length &&
    left.every((id) => right.includes(id))
  );
}

export async function readShares({ targetType, targetId }: Target, signal?: AbortSignal) {
  const item = z.object({
    targetType: z.literal(targetType),
    targetId: z.literal(targetId),
    sharedMembers: members,
  });
  const response = await apiFetch(
    withQuery("/api/work/lookup", { targetType, ids: String(targetId) }),
    {
      schema: z.object({ items: z.tuple([item]) }),
      cache: "no-store",
      signal,
      retry: false,
    },
  );
  return response.items[0].sharedMembers;
}

export async function replaceShares(
  { targetType, targetId }: Target,
  previous: Member[],
  desired: number[],
) {
  const response = await apiFetch(`/api/work/shares/${targetType}/${targetId}`, {
    method: "PUT",
    body: { expectedMembershipIds: previous.map((m) => m.membershipId), membershipIds: desired },
    schema: z.object({ targetType: z.literal(targetType), targetId: z.literal(targetId), members }),
    retry: false,
  });
  if (
    !sameIds(
      response.members.map((m) => m.membershipId),
      desired,
    )
  )
    throw new Error("unconfirmed");
  return response.members;
}

export function WorkShares(props: Target & { disabled?: boolean }) {
  const { role, context, isReadOnly } = useOfficeAccess();
  const allowed = !!context.officeId && (role === "OWNER" || role === "AGENT");
  const availability = useLaunchAvailability({ enabled: allowed });
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  if (
    !context.officeId ||
    !allowed ||
    !availability.isSuccess ||
    availability.data.workSharingAvailable !== true
  )
    return null;
  return (
    <section
      aria-label="공동 담당자"
      className="flex flex-col items-start gap-3 rounded-control border border-line p-4"
    >
      <Button
        variant="outlined"
        size="sm"
        disabled={saving}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "공동 담당자 접기" : "공동 담당자 보기"}
      </Button>
      {open ? (
        <ShareEditor
          key={[context.officeId, props.targetType, props.targetId].join(":")}
          onSaving={setSaving}
          target={props}
          office={context.officeId}
          locked={isReadOnly || !!props.disabled}
        />
      ) : null}
    </section>
  );
}

function ShareEditor({
  target,
  office,
  locked,
  onSaving,
}: {
  onSaving: (busy: boolean) => void;
  target: Target;
  office: number;
  locked: boolean;
}) {
  const roster = useAllApprovedMemberships();
  const query = useQuery({
    queryKey: ["work-shares", office, target.targetType, target.targetId],
    queryFn: ({ signal }) => readShares(target, signal),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [draft, setDraft] = useState<{ base: Member[]; ids: number[] } | null>(null);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [review, setReview] = useState(false);
  const sending = useRef(false);
  const current = query.data ?? [];
  const selected = draft?.ids ?? current.map((m) => m.membershipId);
  const currentIds = current.map((m) => m.membershipId);
  const changed = !sameIds(selected, currentIds);
  const stale =
    draft !== null &&
    !sameIds(
      draft.base.map((m) => m.membershipId),
      currentIds,
    );
  const people = new Map<number, string>();
  for (const person of roster.data?.items ?? []) {
    if (person.role === "AGENT" || person.role === "OWNER")
      people.set(person.membershipId, person.displayName);
  }
  for (const person of [...(draft?.base ?? []), ...current])
    if (!people.has(person.membershipId)) people.set(person.membershipId, person.name);
  const options = [...people].filter(([, name]) => name.includes(search.trim()));
  const disabled =
    locked ||
    pending ||
    query.isFetching ||
    !query.isSuccess ||
    !roster.isSuccess ||
    roster.data?.truncated ||
    review ||
    stale;

  async function save() {
    if (disabled || !draft || sending.current || !changed || selected.length > 20) return;
    sending.current = true;
    onSaving(true);
    setPending(true);
    setMessage("");
    try {
      await replaceShares(target, draft.base, selected);
      setMessage("공동 담당자를 저장했습니다.");
      setDraft(null);
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        setMessage("변경 권한이 없습니다. 대표에게 권한을 확인해 주세요.");
        setReview(true);
        return;
      }
      if (error instanceof ApiError && error.status === 404) {
        setMessage("대상이 삭제되었거나 접근할 수 없습니다. 목록을 다시 확인해 주세요.");
        setReview(true);
        return;
      }
      setReview(true);
      setMessage(
        error instanceof ApiError && error.status === 409
          ? "다른 곳에서 먼저 변경했습니다. 현재 담당자와 내 선택을 비교해 주세요."
          : "저장 결과가 미확정입니다. 다시 저장하기 전에 현재 담당자를 확인해 주세요.",
      );
    } finally {
      try {
        await query.refetch();
      } finally {
        setPending(false);
        onSaving(false);
        sending.current = false;
      }
    }
  }
  if (query.isError || roster.isError)
    return (
      <div role="alert">
        {message} 공동 담당자나 구성원을 확인하지 못했습니다. 권한과 연결을 확인해 주세요.
        <Button
          size="sm"
          variant="outlined"
          onClick={() => {
            void query.refetch();
            void roster.refetch();
          }}
        >
          다시 조회
        </Button>
      </div>
    );
  if (!query.isSuccess || !roster.isSuccess)
    return <p role="status">공동 담당자를 확인하고 있습니다.</p>;
  return (
    <div className="flex w-full flex-col gap-3">
      <p>현재 공동 담당자 · {current.map((m) => m.name).join(", ") || "없음"}</p>
      {message ? <p role="status">{message}</p> : null}
      {roster.data.truncated ? (
        <p role="alert">구성원 전체를 확인할 수 없어 변경할 수 없습니다.</p>
      ) : null}
      {locked ? null : (
        <>
          <p className="text-caption text-ink-2">
            대표와 승인된 중개사를 최대 20명까지 지정할 수 있습니다. 기존 접근 권한은 바뀌지
            않습니다.
          </p>
          <label>
            담당자 검색
            <input
              type="search"
              value={search}
              autoComplete="off"
              className="w-full rounded-control border border-line p-3"
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <fieldset disabled={disabled} className="max-h-60 overflow-y-auto">
            <legend>내 선택 {selected.length}명</legend>
            {options.length === 0 ? <p role="status">일치하는 담당자가 없습니다.</p> : null}
            {options.map(([id, name]) => (
              <label key={id} className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  checked={selected.includes(id)}
                  disabled={!selected.includes(id) && selected.length >= 20}
                  onChange={(e) => {
                    setMessage("");
                    setDraft({
                      base: draft?.base ?? current,
                      ids: e.target.checked ? [...selected, id] : selected.filter((v) => v !== id),
                    });
                  }}
                />
                {name} · 구성원 {id}
              </label>
            ))}
          </fieldset>
          {review || stale ? (
            <>
              <p>
                내 선택 · {selected.map((id) => people.get(id) ?? "확인 필요").join(", ") || "없음"}
              </p>
              <Button
                variant="outlined"
                disabled={pending || query.isFetching}
                onClick={async () => {
                  const result = await query.refetch();
                  if (result.isSuccess) {
                    setDraft(null);
                    setReview(false);
                    setSearch("");
                    setMessage("현재 담당자를 불러왔습니다. 변경이 필요하면 다시 선택해 주세요.");
                  }
                }}
              >
                내 선택을 버리고 최신 담당자 불러오기
              </Button>
            </>
          ) : (
            <Button
              disabled={disabled || !changed || selected.length > 20}
              isLoading={pending}
              onClick={() => void save()}
            >
              공동 담당자 저장
            </Button>
          )}
        </>
      )}
    </div>
  );
}
