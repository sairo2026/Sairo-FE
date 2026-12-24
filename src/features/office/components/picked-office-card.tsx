"use client";

import type { OfficeSearchItem } from "@/lib/api/contracts/office.schema";
import { Button } from "@/shared/components/ui/button";
import { describeOfficeCandidate } from "../model/candidate";

/** 자동완성에서 고른 사무소. 사무소명·지역·등록관청이 자동으로 연결된 것을 확인하고 참여 요청으로 넘어간다. */
export function PickedOfficeCard({
  office,
  isBlocked,
  onConfirm,
  onReset,
}: {
  office: OfficeSearchItem;
  isBlocked: boolean;
  onConfirm: () => void;
  onReset: () => void;
}) {
  return (
    <section
      aria-label="선택한 사무소"
      className="flex flex-col gap-4 rounded-control border border-primary bg-primary-soft px-4 py-4"
    >
      <div className="flex flex-col gap-1">
        <p className="text-caption font-semibold text-primary">선택한 사무소</p>
        <p className="text-body font-semibold text-ink">{office.name}</p>
        <p className="text-caption text-ink-2">{describeOfficeCandidate(office)}</p>
        <p className="text-caption text-ink-2">
          사무소 정보는 이미 등록되어 있어 다시 입력하지 않아도 됩니다. 참여 요청은 대표가 확인한 뒤
          승인합니다.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={isBlocked}
          onClick={onConfirm}
          aria-label={`${office.name} 참여 신청`}
        >
          참여 신청
        </Button>
        <Button size="sm" variant="outlined" onClick={onReset}>
          다시 선택
        </Button>
      </div>
    </section>
  );
}
