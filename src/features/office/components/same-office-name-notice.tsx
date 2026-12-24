"use client";

import { useOfficeAutocomplete } from "../hooks/use-office-autocomplete";
import { describeOfficeCandidate } from "../model/candidate";
import { TextLink } from "@/shared/components/feedback/page-parts";

/**
 * 사무소 등록 중에 입력한 이름과 비슷한 사무소가 이미 있으면 알려 준다. 등록을 막지는 않는다.
 * 조회가 실패하거나 요청이 많아 대기 중이면 아무것도 보이지 않아 등록 입력을 방해하지 않는다.
 */
export function SameOfficeNameNotice({ name }: { name: string }) {
  const auto = useOfficeAutocomplete(name, "");
  if (auto.query.kind !== "name" || auto.error || auto.items.length === 0) return null;
  const shown = auto.items.slice(0, 3);
  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-control bg-primary-soft px-4 py-3 text-caption text-ink"
    >
      <p className="font-semibold">이미 등록된 사무소일 수 있습니다 — 직원으로 참여하시겠어요?</p>
      <ul className="flex flex-col gap-1 text-ink-2">
        {shown.map((office) => (
          <li key={office.officeId}>
            {office.name} · {describeOfficeCandidate(office)}
          </li>
        ))}
      </ul>
      <p className="text-ink-2">
        같은 사무소라면 새로 등록하지 않고 기존 사무소에 참여를 요청해 주세요. 다른 사무소라면
        이대로 등록을 계속할 수 있습니다.
      </p>
      <div>
        <TextLink href="/office/join">기존 사무소 참여하기</TextLink>
      </div>
    </div>
  );
}
