"use client";

import { useCallback, useEffect, useState } from "react";

let dirtyForms = 0;

/** 지금 열린 화면에 저장하지 않은 입력이 있는지. 화면을 옮기게 하는 공통 안내가 내용이 사라진다고 알릴 때 쓴다. */
export function hasUnsavedChanges(): boolean {
  return dirtyForms > 0;
}

/**
 * 입력 중인 값이 처음과 달라졌는데 탭을 닫거나 새로고침·주소 직접 입력으로 떠나려 하면 브라우저의 확인 창을 띄운다.
 * 사이로 안의 화면 이동(링크·뒤로 가기)은 브라우저 이벤트가 아니라 이 확인 창이 막지 못한다. 그 경우 입력은 사라진다.
 * 입력값은 어디에도 저장하지 않는다. 처음 값과의 비교만 메모리에서 한다.
 * 서버 저장에 성공하면 markSaved에 저장한 값을 넘겨 비교 기준을 그 값으로 바꾼다. 그렇지 않으면 저장이 끝나고
 * 화면을 옮기기 전(목록 갱신 중)에 새로고침하거나 탭을 닫을 때 이미 저장된 내용에 경고가 뜬다.
 */
export function useUnsavedChangesGuard(
  values: unknown,
  isEnabled = true,
): { isDirty: boolean; markSaved: (saved: unknown) => void } {
  const [baseline, setBaseline] = useState(() => JSON.stringify(values));
  const markSaved = useCallback((saved: unknown) => setBaseline(JSON.stringify(saved)), []);
  const isDirty = isEnabled && JSON.stringify(values) !== baseline;
  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // 일부 브라우저는 returnValue가 있어야 확인 창을 띄운다. 문구는 브라우저가 정한다.
      event.returnValue = "";
    };
    dirtyForms += 1;
    window.addEventListener("beforeunload", warn);
    return () => {
      dirtyForms -= 1;
      window.removeEventListener("beforeunload", warn);
    };
  }, [isDirty]);
  return { isDirty, markSaved };
}
