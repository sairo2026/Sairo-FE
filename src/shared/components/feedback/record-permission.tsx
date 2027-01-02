"use client";

import Link from "next/link";
import { useState } from "react";
import type { ReactNode } from "react";
import { Button } from "@/shared/components/ui/button";
import { isHiddenRecordName } from "@/shared/lib/hidden-record";
import type { RecordPermission } from "@/shared/session/record-permission";
import { FormNotice } from "./form-frame";
import { PageSkeleton } from "./skeleton";

/** 수정이나 관리 단추가 보이지 않는 이유를 알린다. 제한이 없으면 아무것도 보이지 않는다. */
export function RecordPermissionNotice({ permission }: { permission: RecordPermission }) {
  if (permission.level === "failed") {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-caption text-ink">
        <p>수정 권한을 확인하지 못해 수정 단추를 숨겼습니다.</p>
        <Button size="sm" variant="outlined" onClick={permission.retry}>
          권한 다시 확인
        </Button>
      </div>
    );
  }
  if (permission.level === "view") {
    return (
      <FormNotice>
        {permission.isOthers ? "다른 직원이 담당하는" : "공유받은"} 기록이라 보기만 할 수 있습니다.
        수정이 필요하면 담당자나 대표에게 요청해 주세요.
      </FormNotice>
    );
  }
  if (permission.level === "edit") {
    return (
      <FormNotice>
        공유받은 기록이라 내용만 수정할 수 있습니다. 담당자 변경과 보관은 담당자나 대표에게 요청해
        주세요.
      </FormNotice>
    );
  }
  return null;
}

/**
 * 수정 화면을 수정 권한이 있을 때만 연다. 한 번 연 뒤에는 권한을 다시 확인하는 동안에도 입력을 지우지 않으며,
 * 그 사이 권한이 바뀌었다면 저장할 때 서버가 거절한다.
 */
export function RecordEditGate({
  permission,
  backHref,
  children,
}: {
  permission: RecordPermission;
  backHref: string;
  children: ReactNode;
}) {
  const [isOpened, setIsOpened] = useState(false);
  if (!isOpened && permission.isSettled && permission.canEdit) setIsOpened(true);
  if (isOpened || (permission.isSettled && permission.canEdit)) return <>{children}</>;
  if (!permission.isSettled || permission.level === "checking") {
    return <PageSkeleton label="수정 권한을 확인하는 중입니다." />;
  }
  return (
    <div className="flex flex-col items-start gap-4">
      <RecordPermissionNotice permission={permission} />
      <Link href={backHref} className="text-body text-primary underline clickable-link">
        상세로 돌아가기
      </Link>
    </div>
  );
}

/** 연결된 고객·매물 이름. 볼 수 없는 기록은 열 수 없으므로 링크 없이 서버가 준 표시만 보인다. */
export function RecordNameLink({
  name,
  href,
  className = "font-semibold text-primary hover:underline",
}: {
  name: string;
  href: string;
  className?: string;
}) {
  if (isHiddenRecordName(name)) return <span className="text-ink-2">{name}</span>;
  return (
    <Link href={href} className={className}>
      {name}
    </Link>
  );
}
