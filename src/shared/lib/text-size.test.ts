// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_TEXT_SIZE,
  TEXT_SIZE_ATTRIBUTE,
  TEXT_SIZE_BOOT_SCRIPT,
  TEXT_SIZE_OPTIONS,
  TEXT_SIZE_STORAGE_KEY,
  applyTextSize,
  parseTextSize,
  readStoredTextSize,
  writeStoredTextSize,
} from "./text-size";

function runBootScript() {
  // 서버가 HTML에 넣는 스크립트 문자열을 그대로 실행해 첫 화면 적용 결과를 본다.
  new Function(TEXT_SIZE_BOOT_SCRIPT)();
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute(TEXT_SIZE_ATTRIBUTE);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("글자 크기 값 검증", () => {
  it("허용된 값은 그대로 쓰고 그 밖의 값은 보통으로 되돌린다", () => {
    for (const option of TEXT_SIZE_OPTIONS) expect(parseTextSize(option.value)).toBe(option.value);
    for (const invalid of [null, undefined, "", "huge", "LARGE", 3, {}, "large "]) {
      expect(parseTextSize(invalid)).toBe(DEFAULT_TEXT_SIZE);
    }
  });

  it("선택지는 보통·크게·아주 크게 순서다", () => {
    expect(TEXT_SIZE_OPTIONS.map((option) => option.label)).toEqual(["보통", "크게", "아주 크게"]);
  });
});

describe("저장과 읽기", () => {
  it("저장한 값을 다시 읽으면 같은 값이다", () => {
    expect(writeStoredTextSize("large")).toBe(true);
    expect(readStoredTextSize()).toBe("large");
    expect(writeStoredTextSize("xlarge")).toBe(true);
    expect(readStoredTextSize()).toBe("xlarge");
  });

  it("보통으로 저장하면 저장값을 지운다", () => {
    writeStoredTextSize("large");
    writeStoredTextSize("normal");
    expect(window.localStorage.getItem(TEXT_SIZE_STORAGE_KEY)).toBeNull();
    expect(readStoredTextSize()).toBe("normal");
  });

  it("잘못 저장된 값은 보통으로 복구한다", () => {
    window.localStorage.setItem(TEXT_SIZE_STORAGE_KEY, "gigantic");
    expect(readStoredTextSize()).toBe("normal");
  });

  it("저장소를 쓸 수 없어도 오류 없이 보통을 돌려주고 저장 실패를 알린다", () => {
    vi.spyOn(Object.getPrototypeOf(window.localStorage), "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Object.getPrototypeOf(window.localStorage), "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readStoredTextSize()).toBe("normal");
    expect(writeStoredTextSize("large")).toBe(false);
  });
});

describe("화면 적용", () => {
  it("보통이 아니면 html 속성을 달고 보통이면 속성을 뗀다", () => {
    applyTextSize("large");
    expect(document.documentElement.getAttribute(TEXT_SIZE_ATTRIBUTE)).toBe("large");
    applyTextSize("xlarge");
    expect(document.documentElement.getAttribute(TEXT_SIZE_ATTRIBUTE)).toBe("xlarge");
    applyTextSize("normal");
    expect(document.documentElement.hasAttribute(TEXT_SIZE_ATTRIBUTE)).toBe(false);
  });
});

describe("첫 화면 전에 실행하는 스크립트", () => {
  it("저장된 값이 허용 값이면 html 속성에 적용한다", () => {
    for (const size of ["large", "xlarge"] as const) {
      document.documentElement.removeAttribute(TEXT_SIZE_ATTRIBUTE);
      window.localStorage.setItem(TEXT_SIZE_STORAGE_KEY, size);
      runBootScript();
      expect(document.documentElement.getAttribute(TEXT_SIZE_ATTRIBUTE)).toBe(size);
    }
  });

  it("저장값이 없거나 잘못됐으면 아무 속성도 달지 않는다", () => {
    runBootScript();
    expect(document.documentElement.hasAttribute(TEXT_SIZE_ATTRIBUTE)).toBe(false);
    for (const invalid of ["normal", "huge", "", "xlarge;alert(1)"]) {
      window.localStorage.setItem(TEXT_SIZE_STORAGE_KEY, invalid);
      runBootScript();
      expect(document.documentElement.hasAttribute(TEXT_SIZE_ATTRIBUTE)).toBe(false);
    }
  });

  it("저장소 접근이 막혀도 예외를 던지지 않는다", () => {
    vi.spyOn(Object.getPrototypeOf(window.localStorage), "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(runBootScript).not.toThrow();
  });

  it("스크립트와 앱 코드는 모든 선택지에서 같은 결과를 낸다", () => {
    for (const raw of [...TEXT_SIZE_OPTIONS.map((option) => option.value), "bad", ""]) {
      window.localStorage.setItem(TEXT_SIZE_STORAGE_KEY, raw);
      document.documentElement.removeAttribute(TEXT_SIZE_ATTRIBUTE);
      runBootScript();
      const fromScript = document.documentElement.getAttribute(TEXT_SIZE_ATTRIBUTE);
      document.documentElement.removeAttribute(TEXT_SIZE_ATTRIBUTE);
      applyTextSize(readStoredTextSize());
      expect(fromScript).toBe(document.documentElement.getAttribute(TEXT_SIZE_ATTRIBUTE));
    }
  });
});
