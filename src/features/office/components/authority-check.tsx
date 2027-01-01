"use client";

import { ApiError } from "@/shared/api/client";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { WaitButton } from "@/shared/components/feedback/wait-button";
import { PageHeader } from "@/shared/components/ui/page-header";
import type { AuthorityCheck } from "../hooks/use-co-owners";

/** 대표가 맡긴 권한을 확인하지 못했을 때의 안내. 확인될 때까지 맡은 화면과 단추를 열지 않는다. */
export function AuthorityCheckNotice({ check }: { check: AuthorityCheck }) {
  const { error } = check;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line bg-surface px-4 py-3 text-caption text-ink">
      <p role="alert">
        대표가 맡긴 권한이 있는지 확인하지 못했습니다. 확인될 때까지 구성원 관리와 재위탁 동의를
        열지 않습니다.
      </p>
      <WaitButton
        waitSeconds={error instanceof ApiError ? (error.retryAfterSeconds ?? 0) : 0}
        error={error}
        busy={check.isChecking}
        label="권한 다시 확인"
        busyLabel="확인 중"
        onClick={check.retry}
      />
    </div>
  );
}

/** 구성원 관리 권한이 없을 때의 화면. 확인하지 못한 것이면 권한이 없다고 단정하지 않는다. */
export function StaffAuthorityBlocked({
  title,
  check,
}: {
  title: string;
  check: AuthorityCheck | null;
}) {
  if (!check) return <ErrorScreen kind="forbidden" />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={title} />
      <AuthorityCheckNotice check={check} />
    </div>
  );
}
