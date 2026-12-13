import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const ids = "363,364,365,366,367,368,381,385,386,387,388,389,390,391,392,494,496,510,511,512,539,589,590,591,592,593,598,847,957,958,382,383,384,1333,1334";
const replayIds = process.env.REPLAY_IDS ?? ids;
const dataPath = ".replay-harness/screens.json";
const data = JSON.parse(readFileSync(dataPath, "utf8"));
const selected = new Set(ids.split(","));
const reportedChanges = new Map();

for (const state of data.screens) {
  if (!selected.has(state.id)) continue;
  const [first, ...rest] = state.steps;
  let steps;
  let reason;

  if (Number(state.id) >= 363 && Number(state.id) <= 368) {
    steps = [{ click: "더보기", exact: true }, { click: "매물 보관", exact: true }, ...rest];
    reason = "매물 상세 보관을 더보기 메뉴에서 시작한다.";
  } else if (["382", "383", "384"].includes(state.id)) {
    steps = state.steps.map((step) =>
      step.click === "검색" ? { ...step, exact: true } : step,
    );
    reason = "주소 검색과 구분하여 소유자 검색 버튼을 선택한다.";
  } else if (["1333", "1334"].includes(state.id)) {
    const targetDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
      new Date(Date.now() + 86_400_000),
    );
    steps = state.steps.map((step) => {
      if (step.fill?.[0] === "법정 기한 날짜") {
        return { expectText: "결과 기한은 최초 접수 후 10일과 정식 전환 후 7일 중 이른 시각입니다." };
      }
      if (step.fill?.[0] === "내부 기한 날짜") {
        return { fill: ["내부 목표 날짜", targetDate] };
      }
      return step;
    });
    reason = "서버 결과 기한 안내와 선택 입력인 내부 목표 날짜를 확인한다.";
  } else if (state.id === "381") {
    steps = state.steps.map((step) =>
      step.fill?.[0].startsWith("^가격") ? { fill: ["^보증금", step.fill[1]] } : step,
    );
    reason = "월세 보증금 입력의 현재 필드 이름을 적용한다.";
  } else if (Number(state.id) >= 385 && Number(state.id) <= 392) {
    const label = first.nth === 0 ? "^담당 공인중개사" : "^건물 카테고리";
    steps = [{ select: [label, "direct-entry"] }, ...rest];
    reason = "직접 입력은 두 선택 목록의 항목에서 시작한다.";
  } else if (state.id === "496") {
    const insertAt = state.steps.findIndex((step) => step.select);
    steps = state.steps.toSpliced(insertAt, 0, { click: "담당자 변경", exact: true });
    reason = "담당자 입력 필드를 사용하기 전에 접힌 패널을 펼친다.";
  } else if (["494", "512"].includes(state.id)) {
    const insertAt = state.steps.findIndex((step) => step.click === "후보 추가");
    steps = state.steps.toSpliced(insertAt, 0, { expandStage: "stage-candidates" });
    steps.push({ expectText: "후보 매물 추가" });
    reason = "현재 조율 단계에 따라 접힌 후보 매물 영역을 펼친 다음 추가 창을 확인한다.";
  } else if (["510", "511"].includes(state.id)) {
    steps = [{ expandStage: "stage-customer-time" }, ...state.steps];
    steps.push({ expectText: state.id === "510" ? "고객 링크를 재발급하시겠습니까" : "이 링크는 지금만 볼 수 있습니다" });
    reason = "고객 가능 시간의 접힌 단계를 펼쳐 확인창과 새 링크 표시를 확인한다.";
  } else if (state.id === "539") {
    steps = [
      { expectText: "받은 평가와 이의 내역" },
      { absentTab: "사무소 전체" },
    ];
    reason = "대표에게도 본인의 평가만 노출되는 현행 권한을 확인한다.";
  } else if (["589", "590", "591", "592", "593", "598"].includes(state.id)) {
    steps = state.steps.map((step) => {
      if (step.toggle) return { toggleCurrent: "이메일 광고성 정보 수신" };
      if (step.check) return { check: "공지·혜택 등 광고성 정보의 이메일 수신에 동의합니다" };
      return step;
    });
    reason = "광고성 정보의 별도 동의 및 철회에 승인된 최신 명칭을 사용한다.";
  } else if (state.id === "847") {
    steps = [
      { tab: "신청 비교·선택" },
      { absentTab: "방문 평가" },
      { expectText: "이전에 제출한 평가의 확인이나 철회" },
    ];
    reason = "새 평가 입력 중단과 이전 평가의 권리 행사 안내를 같이 확인한다.";
  } else if (["957", "958"].includes(state.id)) {
    steps = [{ click: "중복 계약으로 제외", exact: true }, ...rest];
    reason = "계약 상세에서 제외 대화상자를 여는 버튼의 현재 이름을 사용한다.";
  }

  if (steps) {
    state.steps = steps;
    reportedChanges.set(state.id, reason);
  }
}

const file = ".replay-harness/run.mjs";
let harness = readFileSync(file, "utf8");
const insertStep = "async function runStep(page, st) {\n  if (st.goto) {";
assert.equal(harness.split(insertStep).length, 2);
harness = harness.replace(insertStep, `async function runStep(page, st) {
  if (st.expandStage) {
    const summary = page.locator("details#" + st.expandStage + ":not([open]) > summary");
    if (await summary.count()) {
      await summary.click();
      page.__clickKinds = [...(page.__clickKinds ?? []), "summary"];
    }
  } else if (st.absentTab) {
    if (await page.getByRole("tab", { name: st.absentTab, exact: true }).count()) {
      throw new Error("정책에 따라 노출하면 안 되는 탭: " + st.absentTab);
    }
  } else if (st.expectText) {
    await page.getByText(st.expectText).first().waitFor({ state: "visible", timeout: 6000 });
  } else if (st.toggleCurrent) {
    await page.getByRole("switch", { name: st.toggleCurrent, exact: true }).click({ timeout: 6000 });
    await settle(page);
    page.__clickKinds = [...(page.__clickKinds ?? []), "switch"];
  } else if (st.goto) {`);

const afterFailure = "    }\n  }\n  await browser.close();";
assert.equal(harness.split(afterFailure).length, 2);
harness = harness.replace(afterFailure, `      const active = browser.contexts().flatMap((context) => context.pages()).at(-1);
      if (active && !active.isClosed()) {
        await active.screenshot({ path: join(OUT, "error-" + s.id + ".png"), timeout: 5000 }).catch(() => {});
      }
    } finally {
      for (const context of browser.contexts()) await context.close();
      writeFileSync(join(OUT, "report-" + shard + ".json"), JSON.stringify(report, null, 1));
    }
  }
  await browser.close();`);

writeFileSync(file, harness);
writeFileSync(dataPath, JSON.stringify(data));
assert.ok(replayIds.split(",").every((id) => selected.has(id)));
writeFileSync(".replay-harness/selected.txt", replayIds);
writeFileSync(".replay-harness/results/state-changes.json", JSON.stringify(Object.fromEntries(reportedChanges), null, 2));
