"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "./button";

/** 목록 위에서 펼쳐 쓰는 상세 조건. 고른 값은 '조건 적용'을 눌러야 목록에 반영된다. */
export function FilterPanel({
  appliedCount,
  error,
  onApply,
  onClear,
  children,
}: {
  appliedCount: number;
  error?: string;
  onApply: () => void;
  onClear: () => void;
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const id = useId();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          variant="outlined"
          aria-expanded={isOpen}
          aria-controls={id}
          onClick={() => setIsOpen((current) => !current)}
        >
          상세 조건 {appliedCount > 0 ? `${appliedCount}개 적용 중` : isOpen ? "닫기" : "열기"}
        </Button>
        {appliedCount > 0 ? (
          <Button size="sm" onClick={onClear}>
            상세 조건 지우기
          </Button>
        ) : null}
      </div>
      <div id={id} hidden={!isOpen}>
        {isOpen ? (
          <form
            noValidate
            aria-label="상세 조건"
            className="flex flex-col gap-4 rounded-card border border-line bg-white p-4 sm:p-6"
            onSubmit={(event) => {
              event.preventDefault();
              onApply();
            }}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
            {error ? <FormAlert>{error}</FormAlert> : null}
            <div>
              <Button type="submit" size="sm" variant="primary">
                조건 적용
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </div>
  );
}
