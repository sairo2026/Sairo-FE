"use client";

import { TextLink } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import type { FirstPaidGuide } from "../model/general-first-paid";

/** 정상 요금 첫 결제의 현재 단계와 다음에 할 일. 이미 그 일을 하는 화면에 있으면 같은 화면으로 가는 링크는 숨긴다. */
export function GeneralFirstPaidGuide({
  guide,
  currentPath,
  isRefreshing,
  onRecheck,
}: {
  guide: FirstPaidGuide;
  currentPath: "/billing" | "/billing/plans";
  isRefreshing: boolean;
  onRecheck: () => void;
}) {
  const link = guide.link && guide.link.href !== currentPath ? guide.link : null;
  return (
    <Card title={guide.title} tone="panel">
      <div className="flex flex-col items-start gap-3">
        <p role="status" className="text-body text-ink-2">
          {guide.body}
        </p>
        {link || guide.canRecheck ? (
          <div className="flex flex-wrap items-center gap-4">
            {link ? <TextLink href={link.href}>{link.label}</TextLink> : null}
            {guide.canRecheck ? (
              <Button variant="outlined" size="sm" isLoading={isRefreshing} onClick={onRecheck}>
                다시 확인
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
