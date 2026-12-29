"use client";

import { useEffect, useState } from "react";

/** 주소창이 접히고 펴지는 변화보다 크고 화면 키보드보다는 작은 높이(px). */
const KEYBOARD_MIN_HEIGHT = 150;
/** 입력을 마치며 누른 버튼의 클릭이 끝난 뒤에 화면을 되돌리기 위한 시간(ms). */
const CLOSE_DELAY_MS = 300;
const INPUTS_WITHOUT_KEYBOARD = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

function opensKeyboard(element: Element | null): boolean {
  if (element instanceof HTMLInputElement) return !INPUTS_WITHOUT_KEYBOARD.has(element.type);
  if (element instanceof HTMLTextAreaElement) return true;
  return element instanceof HTMLElement && element.isContentEditable;
}

/**
 * 화면 키보드가 올라와 있는지 알려 준다. 입력란에 초점이 있으면서 보이는 높이가 크게 줄었을 때만 참이다.
 * 브라우저가 화면 위에 키보드를 겹치는 경우와 앱이 웹 화면 자체를 줄이는 경우를 모두 다룬다.
 */
export function useKeyboardOpen(): boolean {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const viewport = window.visualViewport ?? null;
    // 확대해서 보는 중에는 보이는 높이도 줄어들므로 배율을 되돌려 비교한다.
    const visibleHeight = () => (viewport ? viewport.height * viewport.scale : window.innerHeight);
    // 가로·세로를 돌리면 기준 높이가 달라지므로 화면 폭마다 가장 컸던 높이를 기억한다.
    const fullHeights = new Map<number, number>();
    let closeTimer: number | undefined;
    let isShown = false;

    const update = () => {
      const width = window.innerWidth;
      const height = visibleHeight();
      const full = Math.max(fullHeights.get(width) ?? 0, height, window.innerHeight);
      fullHeights.set(width, full);
      const next = full - height >= KEYBOARD_MIN_HEIGHT && opensKeyboard(document.activeElement);
      window.clearTimeout(closeTimer);
      if (next) {
        isShown = true;
        setIsOpen(true);
      } else if (isShown) {
        closeTimer = window.setTimeout(() => {
          isShown = false;
          setIsOpen(false);
        }, CLOSE_DELAY_MS);
      }
    };

    update();
    viewport?.addEventListener("resize", update);
    window.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      window.clearTimeout(closeTimer);
      viewport?.removeEventListener("resize", update);
      window.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
    };
  }, []);

  return isOpen;
}
