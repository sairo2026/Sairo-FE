/**
 * 창이 닫히거나 목록이 다시 그려진 뒤 키보드 포커스가 사라진 요소(문서 맨 위)에 떨어지지 않게 한다.
 * force가 있으면 그 요소로 옮기고, 없으면 포커스가 사라졌을 때만 fallbacks 중 처음 쓸 수 있는 요소로 옮긴다.
 * 모달의 포커스 복귀가 끝난 다음에 확인하려고 한 틱 뒤에 실행한다.
 */
export function settleFocus(options: {
  force?: HTMLElement | null;
  fallbacks: Array<() => HTMLElement | null | undefined>;
}): void {
  setTimeout(() => {
    if (options.force?.isConnected) {
      options.force.focus();
      return;
    }
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    for (const find of options.fallbacks) {
      const target = find();
      if (target?.isConnected) {
        target.focus();
        return;
      }
    }
  }, 0);
}
