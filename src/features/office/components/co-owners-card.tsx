"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { MutedNote } from "@/shared/components/feedback/page-parts";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog, Modal } from "@/shared/components/ui/modal";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { MAX_MEMBER_COUNT, useAllApprovedMemberships } from "@/shared/session/assignable-members";
import { isWriteOutcomeUnknown, withWriteReference } from "@/shared/lib/write-outcome";
import { removeCoOwner, resumeCoOwner, saveCoOwner, suspendCoOwner } from "../api/office-extra.api";
import type { CoOwner, CoOwnerPermission } from "../api/office-extra.api";
import { coOwnersKey, useCoOwners } from "../hooks/use-co-owners";
import { describeOfficeError, isApiCode } from "../model/messages";

const PERMISSIONS: ReadonlyArray<{ value: CoOwnerPermission; label: string; detail: string }> = [
  {
    value: "STAFF",
    label: "구성원 관리",
    detail: "참여 승인과 초대, 역할 변경, 접근 정지, 고용명부를 맡습니다.",
  },
  {
    value: "CONSENT",
    label: "재위탁 동의",
    detail: "사무소의 재위탁 동의와 철회를 맡습니다.",
  },
];

function describeFailure(error: unknown, fallback: string): string {
  return isWriteOutcomeUnknown(error)
    ? withWriteReference(
        "처리되었는지 확인하지 못했습니다. 목록의 최신 상태를 확인하고, 바뀌지 않았다면 다시 시도해 주세요.",
        error,
      )
    : describeOfficeError(error, fallback);
}

function permissionText(permissions: readonly string[]): string {
  const names = PERMISSIONS.filter((item) => permissions.includes(item.value));
  return names.length > 0 ? names.map((item) => item.label).join(", ") : "권한 없음";
}

function isSuspendedOwner(owner: CoOwner): boolean {
  return owner.status === "SUSPENDED" || Boolean(owner.suspendedAt);
}

function settingText(owner: CoOwner): string {
  return `${permissionText(owner.permissions)} (${isSuspendedOwner(owner) ? "권한 정지" : "사용 중"})`;
}

/** 승인된 구성원을 모든 쪽에 걸쳐 읽어 뒤쪽 직원도 고를 수 있게 한다. */
function CoOwnerMemberField({
  value,
  existing,
  onValueChange,
}: {
  value: string;
  existing: readonly CoOwner[];
  onValueChange: (membershipId: string) => void;
}) {
  const members = useAllApprovedMemberships();
  if (members.isError) {
    return (
      <div className="flex flex-col items-start gap-2">
        <FormAlert>직원 목록을 불러오지 못했습니다.</FormAlert>
        <Button variant="neutral" size="sm" onClick={() => void members.refetch()}>
          직원 목록 다시 불러오기
        </Button>
      </div>
    );
  }
  if (members.isPending) return <MutedNote>직원 목록을 불러오는 중입니다.</MutedNote>;
  const candidates = members.data.items.filter(
    (item) =>
      item.role === "AGENT" && !existing.some((owner) => owner.membershipId === item.membershipId),
  );
  return (
    <>
      {members.data.truncated ? (
        <MutedNote>
          승인된 구성원이 많아 앞쪽 {MAX_MEMBER_COUNT.toLocaleString("ko-KR")}명 중에서만 고를 수
          있습니다. 찾는 직원이 없으면 고객지원에 문의해 주세요.
        </MutedNote>
      ) : null}
      {candidates.length === 0 ? (
        <MutedNote>
          지정할 수 있는 직원이 없습니다. 승인된 중개사 직원만 지정할 수 있습니다.
        </MutedNote>
      ) : (
        <SelectField
          label="직원"
          value={value}
          placeholder="직원을 선택해 주세요."
          options={candidates.map((item) => ({
            value: String(item.membershipId),
            label: item.displayName,
          }))}
          onValueChange={onValueChange}
        />
      )}
    </>
  );
}

function CoOwnerDialog({
  target,
  existing,
  isReloading,
  onReload,
  onClose,
  onSaved,
}: {
  target: CoOwner | null;
  existing: readonly CoOwner[];
  isReloading: boolean;
  onReload: () => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [memberId, setMemberId] = useState(target ? String(target.membershipId) : "");
  const [selected, setSelected] = useState<readonly string[]>(target?.permissions ?? []);
  const [error, setError] = useState<string>();
  // 지금 고른 권한이 어느 설정을 보고 고른 것인지. 저장할 때 이 버전을 보낸다.
  const [base, setBase] = useState(target);
  const [review, setReview] = useState<{ before: CoOwner; after: CoOwner } | null>(null);
  const [isReviewed, setIsReviewed] = useState(false);
  // 서버가 버전이 다르다고 거절했다. 바뀐 설정을 받아 다시 확인하기 전에는 저장하지 않는다.
  const [isConflicted, setIsConflicted] = useState(false);
  const save = useMutation({
    retry: false,
    mutationFn: saveCoOwner,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: coOwnersKey });
      onSaved();
    },
    onError: async (caught) => {
      if (target && isApiCode(caught, "VERSION_CONFLICT")) setIsConflicted(true);
      else {
        setError(describeFailure(caught, "공동 대표를 저장하지 못했습니다. 다시 시도해 주세요."));
      }
      await queryClient.invalidateQueries({ queryKey: coOwnersKey });
    },
  });
  // 저장 중에 받은 목록은 방금 저장한 결과일 수 있어 저장이 끝난 뒤에 견준다.
  const isSettled = !save.isPending && !save.isSuccess;
  const latest = target
    ? existing.find((item) => item.membershipId === target.membershipId)
    : undefined;
  if (isSettled && base && latest && latest.version !== base.version) {
    // 이전 선택을 그대로 두면 다른 곳에서 거둔 권한이 되살아난다. 지금 설정에서 다시 고르게 한다.
    setReview({ before: base, after: latest });
    setBase(latest);
    setSelected(latest.permissions);
    setIsReviewed(false);
    setIsConflicted(false);
  }
  const isRemoved = target !== null && isSettled && latest === undefined;
  const isAlreadyOwner =
    target === null && isSettled && existing.some((item) => String(item.membershipId) === memberId);

  function submit() {
    if (isRemoved || isConflicted) return;
    if (memberId === "" || isAlreadyOwner) {
      setError("공동 대표로 지정할 직원을 선택해 주세요.");
      return;
    }
    const permissions = PERMISSIONS.map((item) => item.value).filter((value) =>
      selected.includes(value),
    );
    if (permissions.length === 0) {
      setError("맡길 권한을 하나 이상 선택해 주세요.");
      return;
    }
    if (review && !isReviewed) {
      setError("바뀐 설정을 확인했다고 표시한 뒤 저장해 주세요.");
      return;
    }
    setError(undefined);
    save.mutate({ membershipId: Number(memberId), permissions, version: base?.version });
  }

  return (
    <Modal
      isOpen
      size="form"
      title={target ? "공동 대표 권한 변경" : "공동 대표 지정"}
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" disabled={save.isPending} onClick={onClose}>
            취소
          </Button>
          <Button isLoading={save.isPending} disabled={isRemoved || isConflicted} onClick={submit}>
            {target ? "권한 저장" : "지정"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {target ? (
          <p className="font-semibold text-ink">{target.displayName}</p>
        ) : (
          <CoOwnerMemberField
            value={isAlreadyOwner ? "" : memberId}
            existing={existing}
            onValueChange={(next) => {
              setMemberId(next);
              setError(undefined);
            }}
          />
        )}
        {isRemoved ? (
          <FormAlert>
            다른 곳에서 공동 대표를 해제해 저장할 수 없습니다. 다시 맡기려면 이 창을 닫고 공동
            대표로 새로 지정해 주세요.
          </FormAlert>
        ) : isConflicted ? (
          <div className="flex flex-col items-start gap-2">
            <FormAlert>
              다른 곳에서 설정이 먼저 바뀌어 저장하지 않았습니다. 지금 설정을 불러와 확인한 뒤에
              저장할 수 있습니다.
            </FormAlert>
            <Button variant="neutral" size="sm" isLoading={isReloading} onClick={onReload}>
              지금 설정 불러오기
            </Button>
          </div>
        ) : review ? (
          <FormAlert>
            다른 곳에서 이 직원의 설정이 바뀌었습니다. 이전 설정은 {settingText(review.before)},
            지금 설정은 {settingText(review.after)}입니다. 아래 선택을 지금 설정으로 바꿨으니
            확인하고 다시 골라 주세요.
          </FormAlert>
        ) : null}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-caption font-semibold text-ink-2">맡길 권한</legend>
          {PERMISSIONS.map((item) => (
            <div key={item.value} className="flex flex-col">
              <Checkbox
                label={item.label}
                checked={selected.includes(item.value)}
                disabled={save.isPending || isRemoved || isConflicted}
                onCheckedChange={(checked) => {
                  setError(undefined);
                  setSelected((now) =>
                    checked ? [...now, item.value] : now.filter((value) => value !== item.value),
                  );
                }}
              />
              <p className="pl-8 text-caption text-ink-2">{item.detail}</p>
            </div>
          ))}
        </fieldset>
        {review && !isRemoved && !isConflicted ? (
          <Checkbox
            label="바뀐 설정을 확인했습니다."
            checked={isReviewed}
            disabled={save.isPending}
            onCheckedChange={(checked) => {
              setError(undefined);
              setIsReviewed(checked);
            }}
          />
        ) : null}
        <MutedNote>
          법에 따른 대표나 대표 등록을 뜻하지 않습니다. 결제, 해지, 사무소 종료, 대표 이전은 지금
          대표만 할 수 있습니다. 저장할 때 본인 확인을 한 번 더 할 수 있습니다.
        </MutedNote>
        {isAlreadyOwner ? (
          <FormAlert>
            고른 직원은 이미 공동 대표로 지정돼 있습니다. 권한을 바꾸려면 이 창을 닫고 목록에서
            [권한 변경]을 눌러 주세요.
          </FormAlert>
        ) : null}
        {error ? <FormAlert>{error}</FormAlert> : null}
      </div>
    </Modal>
  );
}

type AccessChange = { owner: CoOwner; action: "suspend" | "resume" | "remove" };

const CHANGE_COPY: Record<
  AccessChange["action"],
  { title: string; message: string; confirm: string; done: string }
> = {
  suspend: {
    title: "공동 대표 권한 정지",
    message: "맡긴 권한이 바로 멈춥니다. 직원으로 하던 업무는 계속할 수 있습니다.",
    confirm: "권한 정지",
    done: "공동 대표 권한을 정지했습니다.",
  },
  resume: {
    title: "공동 대표 권한 다시 열기",
    message: "맡겼던 권한을 다시 쓸 수 있습니다. 본인 확인을 한 번 더 할 수 있습니다.",
    confirm: "다시 열기",
    done: "공동 대표 권한을 다시 열었습니다.",
  },
  remove: {
    title: "공동 대표 해제",
    message: "맡긴 권한이 바로 끝납니다. 직원으로는 그대로 남습니다.",
    confirm: "공동 대표 해제",
    done: "공동 대표에서 해제했습니다.",
  },
};

const RESUME_CHANGED =
  "다른 곳에서 설정이 바뀌어 권한을 다시 열지 않았습니다. 목록에서 지금 설정을 확인해 주세요.";
const RESUME_REMOVED = "이미 해제된 공동 대표입니다. 다시 맡기려면 공동 대표로 새로 지정해 주세요.";

/** 대표가 직원에게 구성원 관리와 동의 권한을 맡긴다. 서버가 기능을 열고 지정할 수 있다고 알려 준 대표에게만 보인다. */
export function CoOwnersCard({ isReadOnly }: { isReadOnly: boolean }) {
  const queryClient = useQueryClient();
  const query = useCoOwners();
  const [editing, setEditing] = useState<CoOwner | "new" | null>(null);
  const [changing, setChanging] = useState<AccessChange | null>(null);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const [checkingId, setCheckingId] = useState<number | null>(null);
  const change = useMutation({
    retry: false,
    mutationFn: async ({ owner, action }: AccessChange) => {
      if (action === "remove") await removeCoOwner(owner.membershipId);
      else if (action === "resume") await resumeCoOwner(owner.membershipId, owner.version);
      else await suspendCoOwner(owner.membershipId);
    },
    onSuccess: (_, { action }) => setNotice(CHANGE_COPY[action].done),
    onError: (caught, { action }) => {
      if (action === "resume" && isApiCode(caught, "VERSION_CONFLICT")) setError(RESUME_CHANGED);
      else if (action === "resume" && isApiCode(caught, "RESOURCE_NOT_FOUND")) {
        setError(RESUME_REMOVED);
      } else {
        setError(describeFailure(caught, "공동 대표를 바꾸지 못했습니다. 다시 시도해 주세요."));
      }
    },
    onSettled: async () => {
      setChanging(null);
      await queryClient.invalidateQueries({ queryKey: coOwnersKey });
    },
  });
  const data = query.data;
  if (!data?.canManage) return null;

  const shown = changing?.action === "resume" && !change.isPending ? changing.owner : null;
  if (
    shown &&
    data.items.find((item) => item.membershipId === shown.membershipId)?.version !== shown.version
  ) {
    // 확인창에 보인 권한과 달라졌으면 그대로 열지 않는다.
    setChanging(null);
    setError(RESUME_CHANGED);
  }

  /** 다시 열면 맡겼던 권한이 바로 살아나므로 지금 설정을 새로 읽어 보여준 뒤에 확인받는다. */
  async function openResume({ membershipId }: CoOwner) {
    setCheckingId(membershipId);
    const latest = await query.refetch();
    setCheckingId(null);
    const owner = latest.data?.items.find((item) => item.membershipId === membershipId);
    if (latest.isError) {
      setError(
        "지금 설정을 확인하지 못해 권한을 다시 열지 않았습니다. 잠시 후 다시 시도해 주세요.",
      );
    } else if (!owner) {
      setError(RESUME_REMOVED);
    } else if (!isSuspendedOwner(owner)) {
      setNotice("이미 권한이 다시 열려 있습니다.");
    } else setChanging({ owner, action: "resume" });
  }

  function open(next: () => void) {
    setNotice(undefined);
    setError(undefined);
    next();
  }

  return (
    <Card title="공동 대표">
      <div className="flex flex-col gap-4">
        <MutedNote>
          중개사 직원에게 구성원 관리나 재위탁 동의를 맡길 수 있습니다. 법에 따른 대표를 뜻하지
          않으며 최대 10명까지 지정합니다.
        </MutedNote>
        {notice ? <FormNotice>{notice}</FormNotice> : null}
        {error ? <FormAlert>{error}</FormAlert> : null}
        {data.items.length === 0 ? (
          <EmptyState title="지정한 공동 대표가 없습니다." />
        ) : (
          <ul aria-label="공동 대표 목록" className="flex flex-col">
            {data.items.map((owner) => {
              const isSuspended = isSuspendedOwner(owner);
              return (
                <li
                  key={owner.membershipId}
                  className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2 text-body font-semibold text-ink">
                      <span className="min-w-0 break-words">{owner.displayName}</span>
                      <Badge tone={isSuspended ? "yellow" : "green"} statusGroup={null}>
                        {isSuspended ? "권한 정지" : "사용 중"}
                      </Badge>
                    </span>
                    <span className="text-caption text-ink-2">
                      {permissionText(owner.permissions)}
                    </span>
                  </div>
                  {isReadOnly ? null : (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outlined"
                        size="sm"
                        disabled={checkingId !== null}
                        aria-label={`${owner.displayName} 권한 변경`}
                        onClick={() => open(() => setEditing(owner))}
                      >
                        권한 변경
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        isLoading={checkingId === owner.membershipId}
                        disabled={checkingId !== null}
                        aria-label={`${owner.displayName} ${isSuspended ? "권한 다시 열기" : "권한 정지"}`}
                        onClick={() =>
                          open(() =>
                            isSuspended
                              ? void openResume(owner)
                              : setChanging({ owner, action: "suspend" }),
                          )
                        }
                      >
                        {isSuspended ? "다시 열기" : "권한 정지"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={checkingId !== null}
                        aria-label={`${owner.displayName} 공동 대표 해제`}
                        onClick={() => open(() => setChanging({ owner, action: "remove" }))}
                      >
                        해제
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {isReadOnly || data.items.length >= 10 ? null : (
          <Button
            variant="outlined"
            size="sm"
            className="self-start"
            disabled={checkingId !== null}
            onClick={() => open(() => setEditing("new"))}
          >
            공동 대표 지정
          </Button>
        )}
      </div>
      {editing ? (
        <CoOwnerDialog
          target={editing === "new" ? null : editing}
          existing={data.items}
          isReloading={query.isFetching}
          onReload={() => void query.refetch()}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setNotice("공동 대표 권한을 저장했습니다.");
          }}
        />
      ) : null}
      {changing ? (
        <ConfirmDialog
          isOpen
          title={CHANGE_COPY[changing.action].title}
          message={`${changing.owner.displayName}님에게 ${CHANGE_COPY[changing.action].message}${
            changing.action === "resume"
              ? ` 다시 열리는 권한은 ${permissionText(changing.owner.permissions)}입니다.`
              : ""
          }`}
          confirmLabel={CHANGE_COPY[changing.action].confirm}
          isPending={change.isPending}
          onConfirm={() => change.mutate(changing)}
          onCancel={() => setChanging(null)}
        />
      ) : null}
    </Card>
  );
}
