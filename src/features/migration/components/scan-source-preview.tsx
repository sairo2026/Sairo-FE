"use client";

import Image from "next/image";
import { useState } from "react";
import { Button } from "@/shared/components/ui/button";

const ZOOMS = [
  { label: "맞춤", width: "w-full" },
  { label: "150%", width: "w-[150%]" },
  { label: "200%", width: "w-[200%]" },
  { label: "300%", width: "w-[300%]" },
] as const;

export function ScanSourcePreview({
  url,
  name,
  page,
}: {
  url: string | null;
  name: string;
  page: number;
}) {
  const [level, setLevel] = useState(0);
  if (!url) return <p className="mt-2 text-caption text-ink-2">일치하는 원본이 없습니다.</p>;

  if (/\.pdf$/i.test(name)) {
    return (
      <>
        <div className="mt-2 flex flex-wrap gap-3 text-primary">
          <a
            href={`${url}#page=${page}`}
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            원본 PDF {page}쪽 열기
          </a>
          <a href={url} download={name} className="underline">
            원본 PDF 내려받기
          </a>
        </div>
        <p className="mt-2 text-caption text-ink-2">
          새 탭이 해당 쪽으로 이동하지 않으면 PDF 뷰어에서 {page}쪽을 선택해 주세요.
        </p>
      </>
    );
  }

  return (
    <>
      <div
        className="mt-2 flex flex-wrap items-center gap-2"
        role="group"
        aria-label="원본 확대 조절"
      >
        <Button
          variant="outlined"
          size="sm"
          disabled={level === 0}
          onClick={() => setLevel(level - 1)}
        >
          원본 축소
        </Button>
        <Button
          variant="outlined"
          size="sm"
          disabled={level === ZOOMS.length - 1}
          onClick={() => setLevel(level + 1)}
        >
          원본 확대
        </Button>
        <span role="status" className="text-caption text-ink-2">
          {ZOOMS[level]?.label}
        </span>
      </div>
      <div
        role="region"
        aria-label="원본 이미지 이동"
        tabIndex={0}
        className="mt-2 max-h-[480px] min-w-0 overflow-auto rounded-control border border-line focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Image
          src={url}
          alt={`${name} 원본`}
          width={1200}
          height={800}
          unoptimized
          className={`block h-auto max-w-none ${ZOOMS[level]?.width}`}
        />
      </div>
    </>
  );
}
