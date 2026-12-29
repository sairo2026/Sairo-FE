// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { IMPORT_COPY } from "../model/messages";
import { ImportGuide } from "./import-guide";

describe("자료 가져오기 가이드의 연결하지 않은 열 안내", () => {
  afterEach(cleanup);

  it("열 연결 단계에서 보존 방식을 안내한다고만 하고 가져오지 않는다고 단정하지 않는다", () => {
    render(<ImportGuide targetType="CUSTOMER" />);

    expect(screen.getByText(IMPORT_COPY.guideColumnNote)).not.toBeNull();
    expect(IMPORT_COPY.guideColumnNote).not.toMatch(/(?:이전되지|가져오지) 않/);
    expect(IMPORT_COPY.guideColumnNote).toMatch(/열을 연결하는 단계/);
  });

  it("기본 보존 동작 문구와 가이드 문구가 서로 모순되지 않는다", () => {
    // 열 연결 화면의 기본 안내는 '추가 정보로 보존'이다. 가이드가 반대로 말하면 안 된다.
    expect(IMPORT_COPY.preserveDefaultHint).toMatch(/추가 정보로 보존/);
    expect(IMPORT_COPY.guideColumnNote).not.toMatch(/(?:이전되지|가져오지) 않/);
  });
});
