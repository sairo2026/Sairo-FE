// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { RETURN_COPY } from "@/features/billing/model/legal-copy";
import { SUBPROCESSING_COPY } from "@/features/subprocessing/model/copy";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { HELP_SECTIONS } from "../model/help-content";
import { HelpScreen } from "./help-screen";

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterAll(() => stop());
function serveOverview(homeOverview: boolean) {
  server.use(http.get("/api/work/features", () => HttpResponse.json({ homeOverview })));
}

afterEach(() => {
  cleanup();
  server.resetHandlers();
  delete window.__SAIRO_APP__;
});

const pageFiles = Object.keys(import.meta.glob("/src/app/**/page.tsx"));
const routePatterns = pageFiles.map((file) => {
  const segments = file
    .replace(/^\/src\/app/, "")
    .replace(/\/page\.tsx$/, "")
    .split("/")
    .filter((segment) => segment !== "" && !/^\(.+\)$/.test(segment))
    .map((segment) =>
      /^\[.+\]$/.test(segment) ? "[^/]+" : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    );
  return new RegExp(`^/${segments.join("/")}$`);
});

function hrefOf(name: string): string | null {
  return screen.getByRole("link", { name }).getAttribute("href");
}

function hasLink(name: string): boolean {
  return screen.queryByRole("link", { name }) !== null;
}

describe("사용법 안내 내용", () => {
  it("안내 항목 열한 개가 정해진 순서로 있다", () => {
    expect(HELP_SECTIONS.map((section) => section.title)).toEqual([
      "처음 시작하기",
      "고객·매물·계약 등록",
      "오늘 할 일과 기록 찾아보기",
      "쓰던 엑셀 자료 옮기기",
      "방문 조율 실습",
      "임대 만기 확인",
      "월말결산",
      "구독과 결제 확인",
      "자료 내보내기와 구독 종료 후 반환",
      "휴대폰 홈 화면에 설치",
      "문의",
    ]);
    const ids = HELP_SECTIONS.map((section) => section.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("이동 링크는 모두 실제 있는 화면 주소다", () => {
    const hrefs = HELP_SECTIONS.flatMap((section) => section.links.map((link) => link.href));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      const path = href.split("?")[0] ?? href;
      expect([href, routePatterns.some((pattern) => pattern.test(path))]).toEqual([href, true]);
    }
  });

  it("없는 기능과 단정적인 표현은 쓰지 않는다", () => {
    const text = JSON.stringify(HELP_SECTIONS);
    for (const banned of [
      "OCR",
      "긴급 방문",
      "안심번호",
      "광고 자동",
      "영상 교육",
      "즉시 파기",
      "자동으로 제외",
    ]) {
      expect([banned, text.includes(banned)]).toEqual([banned, false]);
    }
  });

  it("앱스토어 앱이 아니라고 알리고 설치 화면으로 안내한다", () => {
    const install = HELP_SECTIONS.find((section) => section.id === "install");
    expect(install?.summary).toContain("앱스토어에서 내려받는 앱이 아니라");
    expect(install?.links[0]?.href).toBe("/install");
  });
});

describe("사용법 화면", () => {
  it("서버에 아직 없는 기능의 안내와 바로 가기는 보이지 않는다", async () => {
    let asked = 0;
    server.use(
      http.get("/api/work/features", () => {
        asked += 1;
        return HttpResponse.json({ code: "RESOURCE_NOT_FOUND", message: "없음" }, { status: 404 });
      }),
    );
    renderOffice(<HelpScreen />, { role: "OWNER" });
    await waitFor(() => expect(asked).toBe(1));
    expect(screen.queryByRole("region", { name: /오늘 할 일과 기록 찾아보기/ })).toBeNull();
    expect(screen.queryByText(/큰 달력 보기/)).toBeNull();
    expect(hasLink("건물별 매물 보기")).toBe(false);
    expect(screen.getByRole("region", { name: /^3\. 쓰던 엑셀 자료 옮기기/ })).not.toBeNull();
  });

  it("목차가 각 안내 항목으로 이동한다", async () => {
    serveOverview(true);
    renderOffice(<HelpScreen />, { role: "OWNER" });
    await screen.findByRole("region", { name: /오늘 할 일과 기록 찾아보기/ });
    expect(screen.getByRole("heading", { level: 1, name: "사용법" })).not.toBeNull();
    const toc = screen.getByRole("navigation", { name: "사용법 목차" });
    const links = within(toc).getAllByRole("link");
    const tocLinks = links.filter((link) => link.getAttribute("href")?.startsWith("#help-"));
    expect(tocLinks).toHaveLength(HELP_SECTIONS.length);
    for (const link of tocLinks) {
      const target = document.getElementById(link.getAttribute("href")?.slice(1) ?? "");
      expect(target?.tagName).toBe("SECTION");
    }
    for (const section of HELP_SECTIONS) {
      const region = screen.getByRole("region", {
        name: new RegExp(section.title),
      });
      expect(within(region).getAllByRole("listitem").length).toBeGreaterThanOrEqual(
        section.steps.length,
      );
    }
  });

  it("단계 목록은 번호가 있는 목록이다", () => {
    renderOffice(<HelpScreen />, { role: "OWNER" });
    const region = screen.getByRole("region", { name: /쓰던 엑셀 자료 옮기기/ });
    const list = within(region).getAllByRole("list")[0];
    expect(list?.tagName).toBe("OL");
  });

  it("엑셀 옮기기는 이전 화면의 제한과 같은 내용을 안내한다", () => {
    renderOffice(<HelpScreen />, { role: "OWNER" });
    const region = screen.getByRole("region", { name: /쓰던 엑셀 자료 옮기기/ });
    const text = region.textContent ?? "";
    expect(text).toContain("가져오기 메뉴가 보이는 직원이 할 수 있습니다");
    expect(text).toContain("'직원 가져오기 권한'에서 허용하거나 회수합니다");
    expect(text).toContain(
      "중개보조원은 대표가 허용한 사람만 고객과 매물 자료를 가져올 수 있습니다",
    );
    expect(text).not.toContain("사무소 대표만 할 수 있습니다");
    expect(text).toContain("XLS, XLSX, CSV");
    expect(text).toContain("최대 4MB");
    expect(text).toContain("미리보기");
    expect(text).toContain("옮길 수 있는 자료는 고객과 매물뿐입니다");
    expect(text).toContain(
      "월 실행 횟수에 제한이 있으면 이번 달 남은 횟수가 파일 올리기 화면에 표시됩니다",
    );
    expect(text).not.toContain("한 달에 5회");
    expect(text).toContain("취소할 수 있는 기간");
    expect(text).toContain(
      "외부 연결, 가져온 뒤 수정, 법정 보존 서류가 생긴 항목은 취소되지 않고 남습니다",
    );
  });

  it("방문 조율은 고객을 나중에 연결할 수 있고 연결한 뒤 링크를 발급한다고 안내한다", () => {
    renderOffice(<HelpScreen />, { role: "OWNER" });
    const text = screen.getByRole("region", { name: /방문 조율 실습/ }).textContent ?? "";
    expect(text).toContain("고객은 나중에 연결할 수 있습니다");
    expect(text).toContain("한 번 연결한 고객은 바꿀 수 없습니다");
    expect(text).toContain("활성 등록된 매물만 고를 수 있습니다");
    expect(text).toContain("'고객 연결'에서 연결합니다");
    expect(text.indexOf("'고객 연결'")).toBeLessThan(text.indexOf("'고객 링크 발급'"));
  });

  it("처음 고객을 등록하기 전에 대표의 재위탁 동의가 필요하다고 안내한다", () => {
    renderOffice(<HelpScreen />, { role: "OWNER" });
    const text = screen.getByRole("region", { name: /고객·매물·계약 등록/ }).textContent ?? "";
    expect(text.indexOf(SUBPROCESSING_COPY.bannerRequiredTitle)).toBeGreaterThan(-1);
    expect(text).toContain(`'${SUBPROCESSING_COPY.bannerAction}'`);
    expect(text).toContain(`'${SUBPROCESSING_COPY.ownerOnly}'`);
    expect(text).toContain("필수 동의가 없으면 고객과 계약을 새로 등록하거나");
  });

  it("임시저장 매물을 여러 건 활성 등록하는 방법과 주소 조건을 안내한다", () => {
    renderOffice(<HelpScreen />, { role: "OWNER" });
    const text = screen.getByRole("region", { name: /고객·매물·계약 등록/ }).textContent ?? "";
    expect(text).toContain("여러 건을 골라 '활성 등록'할 수 있습니다");
    expect(text).toContain("주소가 없는 매물은 등록되지 않으니");
  });

  it("자료 반환 문구는 구독 화면의 반환 안내와 같다", () => {
    renderOffice(<HelpScreen />, { role: "OWNER" });
    const region = screen.getByRole("region", { name: /자료 내보내기와 구독 종료 후 반환/ });
    expect(region.textContent).toContain(RETURN_COPY.body);
  });

  it("만기 알림과 월말결산 파일은 정해진 사실만 쓴다", () => {
    renderOffice(<HelpScreen />, { role: "OWNER" });
    const maturity = screen.getByRole("region", { name: /임대 만기 확인/ }).textContent ?? "";
    expect(maturity).toContain("90일·30일·7일");
    expect(maturity).toContain("대표는 사무소 관리 화면의 '임대 만기 알림'에서");
    expect(maturity).not.toContain("바꾸는 설정은 없습니다");
    const settlement = screen.getByRole("region", { name: /월말결산/ }).textContent ?? "";
    expect(settlement).toContain("CSV");
    expect(settlement).toContain("엑셀 내려받기");
  });

  it("대표에게는 열 수 있는 모든 바로 가기가 보인다", () => {
    renderOffice(<HelpScreen />, { role: "OWNER" });
    expect(hrefOf("가져오기 열기")).toBe("/import");
    expect(hrefOf("내보내기 열기")).toBe("/exports");
    expect(hrefOf("월말결산 열기")).toBe("/settlements");
    expect(hrefOf("임대 만기 90일 이내 계약")).toBe("/contracts?tab=maturity");
    expect(hrefOf("자료 반환 안내")).toBe("/billing/return-guide");
    expect(hrefOf("구성원 보기")).toBe("/members");
    expect(hrefOf("설치 화면 열기")).toBe("/install");
    expect(hrefOf("문의 남기기")).toBe("/support/new");
    expect(hasLink("새 사무소 만들기·참여하기")).toBe(false);
  });

  it("소속공인중개사에게는 대표 전용 화면의 바로 가기를 숨긴다", () => {
    renderOffice(<HelpScreen />, { role: "AGENT" });
    expect(hasLink("가져오기 열기")).toBe(false);
    expect(hasLink("자료 반환 안내")).toBe(false);
    expect(hrefOf("내보내기 열기")).toBe("/exports");
    expect(hrefOf("고객 등록")).toBe("/customers/new");
    expect(screen.getByRole("region", { name: /쓰던 엑셀 자료 옮기기/ })).not.toBeNull();
  });

  it("중개보조원에게는 열 수 없는 화면의 바로 가기를 숨기고 안내 글은 그대로 둔다", () => {
    renderOffice(<HelpScreen />, { role: "DEPUTY" });
    for (const name of [
      "고객 등록",
      "매물 등록",
      "계약 등록",
      "가져오기 열기",
      "내보내기 열기",
      "월말결산 열기",
      "임대 만기 90일 이내 계약",
      "자료 반환 안내",
      "매물 관리 열기",
    ]) {
      expect([name, hasLink(name)]).toEqual([name, false]);
    }
    expect(hrefOf("방문 조율 열기")).toBe("/coordinations");
    expect(hrefOf("구성원 보기")).toBe("/members");
    expect(hrefOf("설치 화면 열기")).toBe("/install");
    expect(screen.getByRole("region", { name: /월말결산/ })).not.toBeNull();
  });

  it("가져오기가 허용된 중개보조원에게는 가져오기 바로 가기를 보인다", () => {
    renderOffice(<HelpScreen />, { role: "DEPUTY", canImport: true });
    expect(hrefOf("가져오기 열기")).toBe("/import");
    expect(hasLink("내보내기 열기")).toBe(false);
  });

  it("사무소 인증 전 사용자에게는 시작 화면만 보이고 업무 화면 바로 가기는 없다", () => {
    renderOffice(<HelpScreen />, { role: null });
    expect(hrefOf("새 사무소 만들기·참여하기")).toBe("/office/start");
    expect(hrefOf("심사 상태 확인")).toBe("/office/review");
    expect(hasLink("고객 등록")).toBe(false);
    expect(hasLink("방문 조율 열기")).toBe(false);
    expect(hrefOf("문의 남기기")).toBe("/support/new");
    expect(hrefOf("내 계정으로")).toBe("/account");
  });

  it("앱 안에서는 구독·결제와 브라우저 설치 안내를 보이지 않는다", () => {
    window.__SAIRO_APP__ = { platform: "ios" };
    renderOffice(<HelpScreen />, { role: "OWNER" });
    expect(screen.queryByRole("region", { name: /구독과 결제 확인/ })).toBeNull();
    expect(screen.queryByRole("region", { name: /휴대폰 홈 화면에 설치/ })).toBeNull();
    expect(hasLink("구독·결제 열기")).toBe(false);
    expect(
      screen.getByRole("region", { name: /자료 내보내기와 구독 종료 후 반환/ }),
    ).not.toBeNull();
  });

  it("구독 안내는 전환 동의가 없으면 결제되지 않고 구독이 끝난다고 알린다", async () => {
    serveOverview(true);
    renderOffice(<HelpScreen />, { role: "OWNER" });
    const text = screen.getByRole("region", { name: /구독과 결제 확인/ }).textContent ?? "";
    expect(text).toContain(
      "정상 요금은 자동으로 결제되지 않고 무료 기간이 끝날 때 구독이 종료됩니다",
    );
    expect(hrefOf("구독·결제 열기")).toBe("/billing");
    await screen.findByRole("link", { name: "건물별 매물 보기" });
    expect(hrefOf("건물별 매물 보기")).toBe("/properties/buildings");
  });

  it("글자 크기 안내가 내 계정으로 이어진다", () => {
    renderOffice(<HelpScreen />, { role: "OWNER" });
    expect(hrefOf("글자 크기 바꾸기")).toBe("/account");
  });
});
