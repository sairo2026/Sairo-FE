import type { FullConfig, FullResult, Reporter, Suite } from "@playwright/test/reporter";

/** 작업 종료 코드와 별도로, 실제 실행한 필수 사례가 모두 한 번에 성공했는지 검사한다. */
export default class RequiredTests implements Reporter {
  private suite?: Suite;

  onBegin(_config: FullConfig, suite: Suite) {
    this.suite = suite;
  }

  onEnd(result: FullResult) {
    const tests = this.suite?.allTests() ?? [];
    const passed = tests.filter(
      (test) =>
        test.expectedStatus === "passed" &&
        test.results.length === 1 &&
        test.results[0]?.status === "passed",
    ).length;
    console.log(`Required browser tests: ${passed}/${tests.length}`);
    if (result.status === "passed" && (!tests.length || passed !== tests.length)) {
      return Promise.resolve({ status: "failed" as const });
    }
  }
}
