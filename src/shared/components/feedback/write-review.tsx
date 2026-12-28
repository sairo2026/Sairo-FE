"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { Button } from "@/shared/components/ui/button";

// 조회 성공만으로 미등록을 단정하지 않는다. 조회 결과는 따로 보관하지 않고 사용자가 직접 대조한다.
export function WriteReview({
  href,
  label,
  read,
  disabled,
  onConfirm,
}: {
  href: string;
  label: string;
  read: () => Promise<unknown>;
  disabled: boolean;
  onConfirm: () => void;
}) {
  const check = useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: async () => {
      await read();
    },
  });
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Link
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        prefetch={false}
        className="text-caption font-semibold underline underline-offset-2"
        onClick={() => {
          if (!check.isPending) check.mutate();
        }}
      >
        {label}에서 확인하기 (새 탭)
      </Link>
      {check.isPending ? <p role="status">최신 내용을 조회하고 있습니다.</p> : null}
      {check.isError ? (
        <p role="status">
          최신 내용을 불러오지 못했습니다. 입력은 그대로 두고 위 링크를 다시 열어 확인해 주세요.
        </p>
      ) : null}
      <Button
        size="sm"
        variant="outlined"
        disabled={!check.isSuccess || disabled}
        onClick={() => {
          if (check.isSuccess && !disabled) onConfirm();
        }}
      >
        변경이 반영되지 않은 것을 확인했습니다
      </Button>
    </div>
  );
}
