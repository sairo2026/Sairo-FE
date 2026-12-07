import { useEffect } from "react";

/**
 * 접힌 단계 행으로 이동할 때 그 행을 먼저 펼친다.
 * 앵커 이동은 접힌 details 안쪽을 보여 주지 못하므로 행 자체를 열어 준다.
 */
export function openStageDetails(id: string) {
  const target = document.getElementById(id);
  if (target instanceof HTMLDetailsElement) target.open = true;
}

/** 주소의 해시(#stage-*)가 바뀌거나 처음부터 붙어 있으면 해당 접힌 행을 펼친다. */
export function useOpenStageOnHash() {
  useEffect(() => {
    function sync() {
      const id = window.location.hash.slice(1);
      if (id.startsWith("stage-")) openStageDetails(id);
    }
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
}
