// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { LAUNCH_AVAILABILITY_QUERY_KEY, LaunchAvailability } from "./launch-availability";

let stop: () => void;
const availability = {
  memberSignup: true,
  officeAdmission: false,
  customerIntake: false,
  customerEmailVerification: false,
};

beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stop());

function signup() {
  renderOffice(
    <LaunchAvailability
      feature="memberSignup"
      back={{ href: "/login", label: "기존 계정으로 로그인" }}
    >
      <button type="button">회원가입 제출</button>
    </LaunchAvailability>,
  );
}

describe("신규 서비스 이용 가능 범위", () => {
  it("서버가 회원가입을 막으면 양식을 숨기고 기존 로그인으로 연결한다", async () => {
    server.use(
      http.get("/api/public/launch-availability", () =>
        HttpResponse.json(
          { ...availability, memberSignup: false },
          { headers: { "Cache-Control": "no-store" } },
        ),
      ),
    );
    signup();
    expect(await screen.findByText(/신규 회원가입을 아직 받지 않습니다/)).not.toBeNull();
    expect(
      within(screen.getByRole("main")).getByRole("heading", { name: "서비스 이용 안내" }),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "회원가입 제출" })).toBeNull();
    expect(screen.getByRole("link", { name: "기존 계정으로 로그인" }).getAttribute("href")).toBe(
      "/login",
    );
  });

  it("이용 가능을 확인한 뒤 재확인이 일시 오류로 끝나도 작성 중인 화면을 유지한다", async () => {
    server.use(http.get("/api/public/launch-availability", () => HttpResponse.json(availability)));
    const { queryClient } = renderOffice(
      <LaunchAvailability feature="memberSignup" back={{ href: "/login", label: "로그인" }}>
        <input aria-label="작성 중" />
      </LaunchAvailability>,
    );
    const input = (await screen.findByLabelText("작성 중")) as HTMLInputElement;
    await userEvent.type(input, "입력 내용");
    server.use(
      http.get("/api/public/launch-availability", () =>
        HttpResponse.json({ code: "SERVICE_UNAVAILABLE", message: "x" }, { status: 503 }),
      ),
    );
    await queryClient.refetchQueries({ queryKey: LAUNCH_AVAILABILITY_QUERY_KEY });
    await waitFor(() =>
      expect(queryClient.getQueryState(LAUNCH_AVAILABILITY_QUERY_KEY)?.status).toBe("error"),
    );
    expect((screen.getByLabelText("작성 중") as HTMLInputElement).value).toBe("입력 내용");
  });

  it("업무 영역 안에서 접수를 막을 때 main을 중첩하지 않는다", async () => {
    server.use(http.get("/api/public/launch-availability", () => HttpResponse.json(availability)));
    renderOffice(
      <main>
        <LaunchAvailability
          feature="customerIntake"
          back={{ href: "/customers", label: "고객 목록 보기" }}
          withinMain
        >
          <button type="button">고객 등록</button>
        </LaunchAvailability>
      </main>,
    );
    const notice = await screen.findByRole("region", { name: "서비스 이용 안내" });
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(within(notice).getByRole("link", { name: "고객 목록 보기" })).not.toBeNull();
  });

  it("조회 실패 때 접수 화면을 열지 않고 재확인 성공 뒤에만 제출 화면을 표시한다", async () => {
    let requests = 0;
    server.use(
      http.get("/api/public/launch-availability", () => {
        requests += 1;
        return requests === 1
          ? HttpResponse.json({ code: "SERVICE_UNAVAILABLE" }, { status: 503 })
          : HttpResponse.json(availability);
      }),
    );
    signup();
    const retry = await screen.findByRole("button", { name: "다시 확인" });
    expect(screen.queryByRole("button", { name: "회원가입 제출" })).toBeNull();
    await userEvent.setup().click(retry);
    expect(await screen.findByRole("button", { name: "회원가입 제출" })).not.toBeNull();
    expect(requests).toBe(2);
  });
});
