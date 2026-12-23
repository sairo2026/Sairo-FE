import { configure } from "@testing-library/react";
import { JSDOM } from "jsdom";
import { afterEach } from "vitest";
import { resetApiCooldowns } from "@/shared/api/client";

// Node 26 exposes a global localStorage getter without a backing file. Vitest
// copies it over jsdom's getter on Windows, leaving window.localStorage undefined.
if (typeof window !== "undefined" && !window.localStorage) {
  const storage = new JSDOM("", { url: "http://localhost/" }).window.localStorage;
  Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
}

configure({ asyncUtilTimeout: 5000 });

// 서버가 지정한 대기(Retry-After) 기록은 시험 사이에 넘어가지 않게 지운다.
afterEach(() => {
  try {
    resetApiCooldowns();
  } catch {
    // client 모듈을 일부만 모의한 시험에서는 이 함수가 없을 수 있다.
  }
});
