"use client";

import { useState } from "react";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { RadioGroup } from "@/shared/components/ui/select-field";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { SCOPE_NOTES, SCOPE_ROWS, STAFF_SCOPE_LABEL } from "../model/record-scope-preview";
import type { StaffScope } from "../model/record-scope-preview";

/**
 * 직원 업무 범위를 고르면 무엇이 달라지는지 미리 보여 준다.
 * 지금 범위를 읽거나 바꾸는 서버 기능이 아직 없어 저장 단추를 두지 않고, 고른 값은 이 화면에만 있다.
 */
export function RecordScopeScreen() {
  const { role } = useOfficeAccess();
  const [scope, setScope] = useState<StaffScope>("ASSIGNED_AND_SHARED");
  if (role !== "OWNER") return <ErrorScreen kind="forbidden" />;
  const other: StaffScope = scope === "ALL" ? "ASSIGNED_AND_SHARED" : "ALL";

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <PageHeader
        title="직원 업무 범위"
        description="직원이 볼 수 있는 기록의 범위에 따라 무엇이 달라지는지 미리 봅니다."
      />
      <FormNotice>
        지금은 미리 보기만 할 수 있습니다. 여기서 범위를 골라도 저장되지 않으며 직원의 권한은 바뀌지
        않습니다.
      </FormNotice>
      <RadioGroup
        legend="미리 볼 범위"
        name="staff-scope"
        value={scope}
        onValueChange={(value) => setScope(value === "ALL" ? "ALL" : "ASSIGNED_AND_SHARED")}
        options={(["ALL", "ASSIGNED_AND_SHARED"] as const).map((value) => ({
          value,
          label: STAFF_SCOPE_LABEL[value],
        }))}
      />
      <Card tone="flat" title={`'${STAFF_SCOPE_LABEL[scope]}'일 때 달라지는 점`}>
        <ul className="flex flex-col divide-y divide-line">
          {SCOPE_ROWS.map((row) => (
            <li key={row.key} className="flex min-w-0 flex-col gap-1 py-4">
              <h3 className="text-body font-semibold text-ink">{row.title}</h3>
              <p className="text-body text-ink">{row[scope]}</p>
              <p className="text-caption text-ink-2">
                {STAFF_SCOPE_LABEL[other]}: {row[other]}
              </p>
            </li>
          ))}
        </ul>
      </Card>
      <Card tone="flat" title="함께 알아 두세요">
        <ul className="list-disc space-y-2 pl-5 text-body text-ink">
          {SCOPE_NOTES.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </Card>
      <Card tone="flat" title="기록마다 수정 허용하기">
        <p className="text-body text-ink">
          고객·매물·업무의 &lsquo;공동 담당자&rsquo;에서 함께 볼 직원을 지정하고, 고칠 수 있는
          직원에게만 &lsquo;수정 허용&rsquo;을 켤 수 있습니다. 사무소 전체를 보는 동안에는 켜 두어도
          달라지는 점이 없습니다.
        </p>
      </Card>
    </div>
  );
}
