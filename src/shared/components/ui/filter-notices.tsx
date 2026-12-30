"use client";

import { FormAlert } from "@/shared/components/feedback/form-frame";
import { SliceNotice } from "./slice-notice";

/** 되살린 상세 조건 가운데 보내지 않은 것을 알린다. 알리지 않으면 거르지 않은 목록을 거른 결과로 오해할 수 있다. */
export function FilterNotices({
  dropped,
  onDismiss,
  isUnchecked,
  onRecheck,
}: {
  /** 뺀 조건의 이름과 이유 */
  dropped: readonly string[];
  onDismiss: () => void;
  /** 고른 조건이 있는데 서버가 상세 조건을 지원하는지 확인하지 못했는지 */
  isUnchecked: boolean;
  onRecheck: () => void;
}) {
  return (
    <>
      <SliceNotice
        message={
          dropped.length > 0
            ? `쓸 수 없는 조건은 빼고 찾았습니다. 뺀 조건: ${dropped.join(", ")}`
            : undefined
        }
        onDismiss={onDismiss}
      />
      {isUnchecked ? (
        <FormAlert>
          상세 조건을 쓸 수 있는지 확인하지 못해 상세 조건 없이 보여 줍니다.{" "}
          <button type="button" className="underline clickable-link" onClick={onRecheck}>
            다시 확인
          </button>
        </FormAlert>
      ) : null}
    </>
  );
}
