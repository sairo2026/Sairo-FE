// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockOfficeState, setMockOfficeState } from "@/mocks/handlers/office";
import { server, startMockServer } from "@/mocks/server";
import { OfficeEvidenceScreen } from "./office-evidence-screen";
import { OfficeRegistrationForm } from "./office-registration-form";
import { OfficeReviewScreen } from "./office-review-screen";
import { OfficeStartScreen } from "./office-start-screen";
import { confirmLegalNotice } from "@/shared/testing/legal-notice";
import { renderOffice } from "@/shared/testing/office-render";

// 나눠 올리기를 끈 배포의 한도도 그대로 지킨다. 켠 배포는 office-evidence-parts.test.tsx에서 본다.
vi.hoisted(() => vi.stubEnv("NEXT_PUBLIC_DOCUMENT_PARTS_ENABLED", "false"));
const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/office/start",
}));

const REVIEWING = { registrationId: 31, currentRevisionNo: 1, entityType: "INDIVIDUAL" } as const;

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockOfficeState();
  navigation.push.mockClear();
  navigation.replace.mockClear();
  vi.unstubAllGlobals();
});

afterAll(() => stopServer());

function isDisabled(element: HTMLElement) {
  return element.hasAttribute("disabled");
}

describe("사무소 생성/참여 선택", () => {
  it("두 경로를 카드로 보여주고 선택하기 전에는 다음을 막는다", async () => {
    renderOffice(<OfficeStartScreen />);
    expect(screen.getByRole("radio", { name: /새 사무소 생성/ })).not.toBeNull();
    expect(screen.getByRole("radio", { name: /기존 사무소 참여/ })).not.toBeNull();
    expect(isDisabled(screen.getByRole("button", { name: "다음" }))).toBe(true);
  });

  it("새 사무소 생성을 고르면 등록 화면으로 이동한다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeStartScreen />);
    await user.click(screen.getByRole("radio", { name: /새 사무소 생성/ }));
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(navigation.push).toHaveBeenCalledWith("/office/register");
  });

  it("기존 사무소 참여를 고르면 검색 화면으로 이동한다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeStartScreen />);
    await user.click(screen.getByRole("radio", { name: /기존 사무소 참여/ }));
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(navigation.push).toHaveBeenCalledWith("/office/join");
  });

  it("자진 종료 뒤에는 기존 사무소 참여를 이어갈 수 있다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeStartScreen />, {
      context: {
        accessCondition: "REMOVED",
        removalReason: "RESIGNED",
        officeId: null,
        role: null,
      },
    });
    expect(screen.queryByRole("radio", { name: /새 사무소 생성/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(navigation.push).toHaveBeenCalledWith("/office/join");
  });

  it("취소하면 접근 안내로 돌아간다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeStartScreen />);
    await user.click(screen.getByRole("button", { name: "취소" }));
    expect(navigation.push).toHaveBeenCalledWith("/access");
  });

  it("진행 중인 등록 신청이 있으면 두 카드를 막고 심사 상태로 안내한다", () => {
    renderOffice(<OfficeStartScreen />, { context: { pendingRegistrationId: 9 } });
    expect(isDisabled(screen.getByRole("radio", { name: /새 사무소 생성/ }))).toBe(true);
    expect(isDisabled(screen.getByRole("radio", { name: /기존 사무소 참여/ }))).toBe(true);
    expect(screen.getByRole("link", { name: "심사 상태 확인하기" }).getAttribute("href")).toBe(
      "/office/review",
    );
  });

  it("진행 중인 참여 요청이 있으면 승인 대기 화면으로 안내한다", () => {
    renderOffice(<OfficeStartScreen />, { context: { pendingMembershipId: 4 } });
    expect(isDisabled(screen.getByRole("radio", { name: /새 사무소 생성/ }))).toBe(true);
    expect(screen.getByRole("link", { name: "참여 요청 상태 확인하기" }).getAttribute("href")).toBe(
      "/office/membership",
    );
  });
});

async function fillLookup(
  user: ReturnType<typeof userEvent.setup>,
  license = "11110-2026-00002",
  businessNumber = "1234567890",
) {
  await user.type(screen.getByLabelText(/^중개사무소 사업자등록번호/), businessNumber);
  await user.type(screen.getByLabelText(/^중개사무소 등록관청/), "서울특별시 종로구");
  await user.type(screen.getByLabelText(/^중개사무소 개설등록번호/), license);
  await user.click(screen.getByRole("button", { name: "다음" }));
}

async function fillDetails(
  user: ReturnType<typeof userEvent.setup>,
  overrides: { officeName?: string; address?: string } = {},
) {
  await user.type(screen.getByLabelText(/^사무소명/), overrides.officeName ?? "새사무소");
  await user.type(screen.getByLabelText(/^사무소 대표자명/), "김대표");
  await user.type(screen.getByLabelText(/^사무소 대표 연락처/), "01011112222");
  await user.type(
    screen.getByLabelText(/^중개사무소 주소/),
    overrides.address ?? "서울시 종로구 1",
  );
  await user.selectOptions(screen.getByLabelText(/^신청자의 등록관계/), "대표 본인");
  await confirmLegalNotice(user, "사무소 대표로서 위 내용을 확인했습니다.");
}

describe("사무소 등록 신청", () => {
  it("개설등록번호 칸에 사업자등록번호를 넣으면 조회하지 않고 바로 알려 준다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    expect(screen.getByText("사업자등록증에 적힌 숫자 10자리입니다.")).not.toBeNull();
    await fillLookup(user, "123-45-67890");
    expect(screen.getByText(/사업자등록번호와 같은 번호입니다/)).not.toBeNull();
    expect(screen.queryByLabelText(/^사무소명/)).toBeNull();
  });

  it("등록번호를 비우면 검증 오류를 보여주고 조회하지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(screen.getByText("등록관청을 입력해 주세요.")).not.toBeNull();
    expect(screen.getByText("개설등록번호를 입력해 주세요.")).not.toBeNull();
    expect(screen.getByText("사업자등록번호 10자리를 입력해 주세요.")).not.toBeNull();
  });

  it("사업자등록번호는 등록번호 단계에서 하이픈 형식으로 받는다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await user.type(screen.getByLabelText(/^중개사무소 사업자등록번호/), "1234567890");
    expect((screen.getByLabelText(/^중개사무소 사업자등록번호/) as HTMLInputElement).value).toBe(
      "123-45-67890",
    );
  });

  it("이미 등록된 사무소면 신규 등록을 막고 참여 화면으로 안내한다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await fillLookup(user, "11110-2026-00001");
    expect(await screen.findByText(/이미 등록된 사무소입니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "기존 사무소 참여하기" }).getAttribute("href")).toBe(
      "/office/join",
    );
    expect(screen.queryByLabelText(/^사무소명/)).toBeNull();
  });

  it("새 조합이면 기본 정보 입력으로 넘어간다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await fillLookup(user);
    expect(await screen.findByLabelText(/^사무소명/)).not.toBeNull();
    const description = screen.getByText(
      /사무소 확인을 위해 개설등록증, 사업자등록증, 대표 자격증 사본을 받으며/,
    );
    expect(description.closest("details")).toBeNull();
    expect(description.textContent).toContain("확인에만 사용합니다.");
    expect(description.textContent?.match(/다\./g)?.length).toBe(1);
    expect(description.textContent).not.toContain("보증하지");
    const scope = screen.getByText(/관할 등록관청의 기록과 일치함을 보증하지 않습니다/);
    expect(scope.closest("details")?.textContent).toContain("사무소 인증 안내 자세히 보기");
    expect(scope.textContent).toContain("등록관청 신고는 사무소가 직접 해야 합니다.");
    expect(screen.queryByText(/사이로의 사무소 인증은 등록관청 기록과의 일치를/)).toBeNull();
    expect(screen.queryByText(/대표 자격은 다음 단계에서/)).toBeNull();
    expect(screen.queryByText(/제출하면 작성 중 상태의 신청이 만들어지고/)).toBeNull();
  });

  it("조회가 실패하면 오류를 안내한다", async () => {
    server.use(http.get("/api/offices/lookup", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await fillLookup(user);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "서버에서 요청을 처리하지 못했습니다",
    );
  });

  it("조회 서버가 응답하지 못하면 정보를 직접 입력해 이어 갈 수 있다", async () => {
    server.use(http.get("/api/offices/lookup", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await fillLookup(user);
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "정보 직접 입력" }));
    expect(await screen.findByLabelText(/^사무소명/)).not.toBeNull();
    expect(
      screen.getByRole("heading", { name: /신규 사무소 정보 조회에 실패했습니다/ }),
    ).not.toBeNull();
  });

  it("조회 실패 뒤 두 번호를 같게 고치면 직접 입력으로 넘어가지 않고 그 칸에 알린다", async () => {
    server.use(http.get("/api/offices/lookup", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await fillLookup(user);
    await screen.findByRole("alert");
    const license = screen.getByLabelText(/^중개사무소 개설등록번호/);
    const business = screen.getByLabelText(/^중개사무소 사업자등록번호/) as HTMLInputElement;
    await user.clear(license);
    await user.type(license, business.value);
    await user.click(screen.getByRole("button", { name: "정보 직접 입력" }));
    expect(await screen.findByText(/사업자등록번호와 같은 번호입니다/)).not.toBeNull();
    expect(screen.queryByLabelText(/^사무소명/)).toBeNull();
    await user.clear(license);
    await user.type(license, "11110-2026-00001");
    await user.click(screen.getByRole("button", { name: "정보 직접 입력" }));
    expect(await screen.findByLabelText(/^사무소명/)).not.toBeNull();
  });

  it("숫자가 하나도 없는 개설등록번호는 조회하지 않고 등록증 번호를 다시 확인하게 한다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await fillLookup(user, "우리공인중개사");
    expect(await screen.findByText(/개설등록번호에는 숫자가 들어 있어야 합니다/)).not.toBeNull();
  });

  it("기본 정보가 비어 있으면 필드별 오류를 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await fillLookup(user);
    await screen.findByLabelText(/^사무소명/);
    await confirmLegalNotice(user, "사무소 대표로서 위 내용을 확인했습니다.");
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(screen.getByText("사무소명을 입력해 주세요.")).not.toBeNull();
    expect(screen.getByText("연락처는 숫자 7~15자리로 입력해 주세요.")).not.toBeNull();
    expect(screen.getByText("신청자의 등록관계를 선택해 주세요.")).not.toBeNull();
  });

  it("제출하면 작성 중 신청을 만들고 증빙 업로드로 이동한다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await fillLookup(user);
    await screen.findByLabelText(/^사무소명/);
    await fillDetails(user);
    // 입력은 자르거나 바꾸지 않고 보존한다. 표준 휴대폰 표기로 맞추는 것은 제출할 때다.
    expect((screen.getByLabelText(/^사무소 대표 연락처/) as HTMLInputElement).value).toBe(
      "01011112222",
    );
    await user.click(screen.getByRole("button", { name: "다음" }));
    await waitFor(() =>
      expect(navigation.push).toHaveBeenCalledWith(
        "/office/register/evidence?registrationId=31&entity=INDIVIDUAL",
      ),
    );
  });

  it("사업자번호가 겹치면 경고 값을 증빙 화면에 넘긴다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await fillLookup(user, undefined, "1111111111");
    await screen.findByLabelText(/^사무소명/);
    await fillDetails(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    await waitFor(() =>
      expect(navigation.push.mock.calls[0]?.[0]).toContain("warning=DUPLICATE_BUSINESS_NUMBER"),
    );
  });

  it("진행 중인 신청이 있으면 심사 상태 링크와 함께 안내한다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await fillLookup(user);
    await screen.findByLabelText(/^사무소명/);
    await fillDetails(user, { officeName: "진행중사무소" });
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect((await screen.findByRole("alert")).textContent).toContain("이미 진행 중인 사무소 신청");
    expect(screen.getByRole("link", { name: "심사 상태 확인하기" })).not.toBeNull();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("서버가 필드 오류를 돌려주면 해당 입력 아래에 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await fillLookup(user);
    await screen.findByLabelText(/^사무소명/);
    await fillDetails(user, { officeName: "형식오류사무소" });
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(
      await screen.findByText("올바르지 않은 값입니다. 입력한 내용을 확인해 주세요."),
    ).not.toBeNull();
  });

  it("요청이 너무 많으면 대기 안내를 보여준다", async () => {
    server.use(http.post("/api/office-registrations", () => mockErrors.rateLimited(90)));
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await fillLookup(user);
    await screen.findByLabelText(/^사무소명/);
    await fillDetails(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect((await screen.findByRole("alert")).textContent).toContain("1분 30초 뒤에 다시 시도");
  });

  it("이전을 누르면 등록번호 단계로 돌아간다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeRegistrationForm />);
    await fillLookup(user);
    await screen.findByLabelText(/^사무소명/);
    await user.click(screen.getByRole("button", { name: "이전" }));
    expect(screen.getByLabelText(/^중개사무소 등록관청/)).not.toBeNull();
  });
});

function pngFile(name = "file.png", size = 10) {
  return new File([new Uint8Array(size)], name, { type: "image/png" });
}

/** 증빙 제출은 사무소 대표 안내(②)를 확인해야 열린다. */
async function confirmEvidenceNotice(user: ReturnType<typeof userEvent.setup>) {
  await confirmLegalNotice(user, "사무소 대표로서 위 내용을 확인했습니다.");
}

async function selectAllIndividual(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(screen.getByLabelText("중개사무소 개설등록증"), pngFile("a.png"));
  await user.upload(screen.getByLabelText("중개사무소 사업자등록증"), pngFile("b.png"));
  await user.upload(screen.getByLabelText("공인중개사 자격증"), pngFile("c.png"));
  await confirmEvidenceNotice(user);
}

describe("증빙 업로드", () => {
  it("신청 번호가 없으면 안내만 보여준다", () => {
    renderOffice(<OfficeEvidenceScreen registrationId={null} entity="INDIVIDUAL" />);
    expect(screen.getByText("신청 정보를 찾을 수 없습니다")).not.toBeNull();
  });

  it("가림 안내와 보관 안내를 문서 문구대로 보여준다", () => {
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    expect(
      screen.getByText(/가리지 않은 파일은 자동으로 가려지거나 거절될 수 있습니다/),
    ).not.toBeNull();
    expect(
      screen.getByText(/사무소 확인을 위해 보관하며, 현재는 자동으로 삭제되지 않습니다/),
    ).not.toBeNull();
  });

  it("개인 신청은 세 종류를 받고 선택하지 않으면 칸마다 사유를 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    await confirmEvidenceNotice(user);
    expect(screen.queryByLabelText("법인 대표권한 확인자료")).toBeNull();
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(screen.getAllByText("파일을 선택해 주세요.")).toHaveLength(3);
  });

  it("선택한 파일 이름을 칸에 보여주고 선택 상태를 보조기기에 알린다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    expect(screen.getAllByText("컴퓨터에서 파일 선택")).toHaveLength(3);
    expect(screen.getAllByText("아직 선택하지 않았습니다.")).toHaveLength(3);
    await user.upload(screen.getByLabelText("중개사무소 개설등록증"), pngFile("a.png"));
    expect(screen.getByText("a.png")).not.toBeNull();
    expect(screen.getAllByText("아직 선택하지 않았습니다.")).toHaveLength(2);
    expect(screen.getByText(/^선택됨/)).not.toBeNull();
  });

  it("법인 신청이면 두 종류를 더 받는다", async () => {
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="CORPORATION" />);
    expect(screen.getByLabelText("법인 대표권한 확인자료")).not.toBeNull();
    expect(screen.getByLabelText("신청자 등록관계 확인자료")).not.toBeNull();
  });

  it("형식이 맞지 않는 파일은 해당 칸에 사유를 표시한다", async () => {
    const user = userEvent.setup({ applyAccept: false });
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    await user.upload(
      screen.getByLabelText("중개사무소 개설등록증"),
      new File(["x"], "a.exe", { type: "application/x-msdownload" }),
    );
    expect(screen.getByText("파일 형식은 PDF, JPG, PNG만 올릴 수 있습니다.")).not.toBeNull();
  });

  it("4MB를 넘는 파일은 사유를 표시한다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    await user.upload(
      screen.getByLabelText("중개사무소 사업자등록증"),
      pngFile("big.png", 4_000_001),
    );
    expect(screen.getByText("파일은 한 장당 4MB 이하여야 합니다.")).not.toBeNull();
  });

  it("파일 한 장은 4MB 이하여도 선택한 파일의 합이 4MB를 넘으면 사유를 표시하고 그 파일을 받지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    await confirmEvidenceNotice(user);
    await user.upload(screen.getByLabelText("중개사무소 개설등록증"), pngFile("a.png", 2_500_000));
    expect(screen.queryByText(/선택한 파일을 모두 합해 4MB/)).toBeNull();
    await user.upload(
      screen.getByLabelText("중개사무소 사업자등록증"),
      pngFile("b.png", 1_500_001),
    );
    expect(screen.getByText(/선택한 파일을 모두 합해 4MB 이하여야 합니다/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(screen.getAllByText("파일을 선택해 주세요.").length).toBeGreaterThan(0);
  });

  it("모두 선택해 등록하면 종류와 파일을 짝지어 보내고 심사 상태로 이동한다", async () => {
    const sent: unknown[] = [];
    const baseFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/evidence")) sent.push(init?.body);
      return baseFetch(input, init);
    });
    const user = userEvent.setup();
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    await selectAllIndividual(user);
    await user.click(screen.getByRole("button", { name: "등록" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/review"));
    const body = sent[0];
    expect(body).toBeInstanceOf(FormData);
    const form = body as FormData;
    expect(form.getAll("evidenceType")).toEqual([
      "BROKERAGE_LICENSE",
      "BUSINESS_CERTIFICATE",
      "REPRESENTATIVE_QUALIFICATION",
    ]);
    expect(form.getAll("file")).toHaveLength(3);
  });

  it("서버가 파일을 거부하면 해당 칸에 사유를 보여준다", async () => {
    setMockOfficeState({ evidenceMode: "invalid-file" });
    const user = userEvent.setup();
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    await selectAllIndividual(user);
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(
      await screen.findByText("올바르지 않은 값입니다. 입력한 내용을 확인해 주세요."),
    ).not.toBeNull();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("이미 심사 중이면 심사 상태 링크를 안내한다", async () => {
    setMockOfficeState({ evidenceMode: "invalid-transition" });
    const user = userEvent.setup();
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    await selectAllIndividual(user);
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(await screen.findByRole("link", { name: "심사 상태 확인하기" })).not.toBeNull();
  });

  it("사업자번호 중복 경고를 알려 준다", () => {
    renderOffice(
      <OfficeEvidenceScreen
        registrationId={31}
        entity="INDIVIDUAL"
        warning="DUPLICATE_BUSINESS_NUMBER"
      />,
    );
    expect(screen.getByText(/같은 사업자등록번호의 사무소가 이미 있습니다/)).not.toBeNull();
  });

  it("네트워크 요청이 429면 대기 안내를 보여준다", async () => {
    server.use(
      http.post("/api/office-registrations/:id/evidence", () => mockErrors.rateLimited(30)),
    );
    const user = userEvent.setup();
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    await selectAllIndividual(user);
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect((await screen.findByRole("alert")).textContent).toContain("30초 뒤에 다시 시도");
  });
});

describe("심사 상태", () => {
  it("불러오는 동안 로딩을 보여준다", async () => {
    renderOffice(<OfficeReviewScreen />);
    expect(screen.getByText("심사 상태를 불러오는 중입니다.")).not.toBeNull();
    await screen.findByText("진행 중인 사무소 인증 신청이 없습니다.");
  });

  it("신청이 없으면 시작 화면으로 안내한다", async () => {
    renderOffice(<OfficeReviewScreen />);
    expect(await screen.findByText("진행 중인 사무소 인증 신청이 없습니다.")).not.toBeNull();
    expect(
      screen.getByRole("link", { name: "사무소 생성/참여 선택으로 이동" }).getAttribute("href"),
    ).toBe("/office/start");
  });

  it("불러오지 못하면 오류 화면에서 다시 시도할 수 있다", async () => {
    server.use(http.get("/api/office-registrations/me", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<OfficeReviewScreen />);
    expect(await screen.findByText("문제가 발생했습니다")).not.toBeNull();
    server.resetHandlers();
    setMockOfficeState({
      registration: {
        registrationId: 31,
        status: "PENDING_REVIEW",
        currentRevisionNo: 1,
        entityType: "INDIVIDUAL",
      },
    });
    await user.click(screen.getByRole("button", { name: /다시 시도/ }));
    expect(await screen.findByText(/^서류를 확인하고 있습니다\./)).not.toBeNull();
  });

  it("심사 중에는 확인을 신청 철회보다 먼저 둔다", async () => {
    setMockOfficeState({ registration: { ...REVIEWING, status: "PENDING_REVIEW" } });
    renderOffice(<OfficeReviewScreen />);
    const confirm = await screen.findByRole("button", { name: "확인" });
    const withdraw = screen.getByRole("button", { name: "신청 철회" });
    expect(
      confirm.compareDocumentPosition(withdraw) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText(/심사 결과는 이 화면에 표시됩니다/)).not.toBeNull();
  });

  describe("심사 상태 자동 조회", () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => {
      cleanup();
      vi.useRealTimers();
    });

    async function openPendingReview() {
      setMockOfficeState({ registration: { ...REVIEWING, status: "PENDING_REVIEW" } });
      renderOffice(<OfficeReviewScreen />);
      await screen.findByRole("button", { name: "확인" });
    }

    const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

    it("보완 요청으로 바뀌면 새로 고치지 않아도 재제출 화면을 보여준다", async () => {
      await openPendingReview();
      setMockOfficeState({ registration: { ...REVIEWING, status: "SUPPLEMENT_REQUESTED" } });
      await advance(31_000);
      expect(await screen.findByRole("button", { name: "보완 서류 재제출" })).not.toBeNull();
    });

    it("조회가 일시적으로 실패해도 멈추지 않고, 복구되면 바뀐 결과를 보여준다", async () => {
      await openPendingReview();
      let failed = 0;
      server.use(
        http.get("/api/office-registrations/me", () => {
          failed += 1;
          return mockErrors.server();
        }),
      );
      await advance(45_000);
      expect(await screen.findByText(/최신 내용을 불러오지 못했습니다/)).not.toBeNull();
      expect(failed).toBeGreaterThan(0);
      server.resetHandlers();
      setMockOfficeState({ registration: { ...REVIEWING, status: "SUPPLEMENT_REQUESTED" } });
      await advance(31_000);
      expect(await screen.findByRole("button", { name: "보완 서류 재제출" })).not.toBeNull();
    });

    it("서버가 기다리라고 한 시간에는 다시 조회하지 않고, 지나면 이어서 조회한다", async () => {
      await openPendingReview();
      let requests = 0;
      server.use(
        http.get("/api/office-registrations/me", () => {
          requests += 1;
          return mockErrors.rateLimited(120);
        }),
      );
      await advance(31_000);
      await waitFor(() => expect(requests).toBe(1));
      expect(await screen.findByText(/최신 내용을 불러오지 못했습니다/)).not.toBeNull();
      await advance(100_000);
      expect(requests).toBe(1);
      server.resetHandlers();
      setMockOfficeState({ registration: { ...REVIEWING, status: "SUPPLEMENT_REQUESTED" } });
      await advance(25_000);
      expect(await screen.findByRole("button", { name: "보완 서류 재제출" })).not.toBeNull();
    });

    it("권한이 회수되면 자동 조회를 멈춘다", async () => {
      await openPendingReview();
      let requests = 0;
      server.use(
        http.get("/api/office-registrations/me", () => {
          requests += 1;
          return mockErrors.forbidden();
        }),
      );
      await advance(31_000);
      await waitFor(() => expect(requests).toBe(1));
      await advance(90_000);
      expect(requests).toBe(1);
    });
  });

  it("심사 진행 중 설명은 예상 소요 시간까지 보이고 나머지는 자세히 보기에 접는다", async () => {
    setMockOfficeState({
      registration: {
        registrationId: 31,
        status: "PENDING_REVIEW",
        currentRevisionNo: 1,
        entityType: "INDIVIDUAL",
      },
    });
    renderOffice(<OfficeReviewScreen />);
    const summary = await screen.findByText(
      /^서류를 확인하고 있습니다\..*접수 후 2영업일 안에 결과를 안내하는 것을 목표로 합니다\.$/,
    );
    expect(summary.closest("details")).toBeNull();
    const more = screen.getByText("심사 안내 자세히 보기").closest("details");
    expect(more).not.toBeNull();
    expect(more?.textContent).toContain("서류의 상태에 따라 더 걸릴 수 있습니다");
    expect(more?.textContent).toContain("재심사하거나 인증이 회수될 수 있습니다");
  });

  it.each(["DRAFT", "SUPPLEMENT_REQUESTED"] as const)(
    "%s 상태에서는 화면 제목과 어긋나는 요약 문장을 빼고 심사 안내를 전부 접어 둔다",
    async (status) => {
      setMockOfficeState({
        registration: {
          registrationId: 31,
          status,
          currentRevisionNo: 1,
          entityType: "INDIVIDUAL",
        },
      });
      renderOffice(<OfficeReviewScreen />);
      const more = (await screen.findByText("심사 안내 자세히 보기")).closest("details");
      expect(more?.textContent).toContain("서류를 확인하고 있습니다.");
      expect(more?.textContent).toContain(
        "접수 후 2영업일 안에 결과를 안내하는 것을 목표로 합니다",
      );
      // 요약 문장이 접힌 안내 밖에 따로 보이지 않는다.
      const visible = screen.getAllByText(/서류를 확인하고 있습니다\./);
      expect(visible.every((node) => node.closest("details") !== null)).toBe(true);
    },
  );

  it("작성 중이면 증빙 이어가기와 철회를 보여준다", async () => {
    setMockOfficeState({
      registration: {
        registrationId: 31,
        status: "DRAFT",
        currentRevisionNo: 1,
        entityType: "INDIVIDUAL",
      },
    });
    const user = userEvent.setup();
    renderOffice(<OfficeReviewScreen />);
    await user.click(await screen.findByRole("button", { name: "증빙 업로드 이어가기" }));
    expect(navigation.push).toHaveBeenCalledWith("/office/register/evidence?registrationId=31");
    expect(screen.getByRole("button", { name: "신청 철회" })).not.toBeNull();
  });

  it("심사 중에는 2영업일 목표와 재심사 안내를 보여준다", async () => {
    setMockOfficeState({
      registration: {
        registrationId: 31,
        status: "PENDING_REVIEW",
        currentRevisionNo: 1,
        entityType: "INDIVIDUAL",
      },
    });
    renderOffice(<OfficeReviewScreen />);
    expect(
      await screen.findByText(/접수 후 2영업일 안에 결과를 안내하는 것을 목표로 합니다/),
    ).not.toBeNull();
    expect(screen.getByText(/재심사하거나 인증이 회수될 수 있습니다/)).not.toBeNull();
  });

  it("심사 중에는 상태 배지 없이 확인 버튼으로 접근 안내에 돌아간다", async () => {
    setMockOfficeState({
      registration: {
        registrationId: 31,
        status: "PENDING_REVIEW",
        currentRevisionNo: 1,
        entityType: "INDIVIDUAL",
      },
    });
    const user = userEvent.setup();
    renderOffice(<OfficeReviewScreen />);
    expect(
      await screen.findByRole("heading", { name: "신규 사무소 등록 심사 진행 중입니다." }),
    ).not.toBeNull();
    expect(screen.queryByText("심사 중")).toBeNull();
    await user.click(screen.getByRole("button", { name: "확인" }));
    expect(navigation.push).toHaveBeenCalledWith("/access");
  });

  it("보완 요청이면 사유와 기한과 재제출 버튼을 보여준다", async () => {
    setMockOfficeState({
      registration: {
        registrationId: 31,
        status: "SUPPLEMENT_REQUESTED",
        currentRevisionNo: 1,
        entityType: "INDIVIDUAL",
        supplementReason: "사업자등록증을 다시 올려 주세요",
        supplementDueAt: "2026-11-20T09:00:00+09:00",
      },
    });
    const user = userEvent.setup();
    renderOffice(<OfficeReviewScreen />);
    expect(await screen.findByText("사업자등록증을 다시 올려 주세요")).not.toBeNull();
    expect(screen.getByText("2026-11-20 09:00")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "보완 서류 재제출" }));
    expect(navigation.push).toHaveBeenCalledWith("/office/register/evidence?registrationId=31");
  });

  it("신청을 철회하면 확인 대화상자를 거쳐 철회 안내를 보여준다", async () => {
    setMockOfficeState({
      registration: {
        registrationId: 31,
        status: "PENDING_REVIEW",
        currentRevisionNo: 1,
        entityType: "INDIVIDUAL",
      },
    });
    const user = userEvent.setup();
    renderOffice(<OfficeReviewScreen />);
    await user.click(await screen.findByRole("button", { name: "신청 철회" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "철회" }));
    expect(
      await screen.findByText("신청을 철회했습니다.", { selector: "p[role=status]" }),
    ).not.toBeNull();
    expect(await screen.findByText("취소")).not.toBeNull();
  });

  it("철회가 실패하면 오류를 보여준다", async () => {
    setMockOfficeState({
      registration: {
        registrationId: 31,
        status: "PENDING_REVIEW",
        currentRevisionNo: 1,
        entityType: "INDIVIDUAL",
      },
    });
    server.use(http.post("/api/office-registrations/:id/cancel", () => mockErrors.rateLimited(60)));
    const user = userEvent.setup();
    renderOffice(<OfficeReviewScreen />);
    await user.click(await screen.findByRole("button", { name: "신청 철회" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "철회" }));
    expect((await screen.findByRole("alert")).textContent).toContain("1분 뒤에 다시 시도");
  });

  it("반려되면 사유와 재신청 시작을 보여주고 시작 화면으로 이동한다", async () => {
    setMockOfficeState({
      registration: {
        registrationId: 31,
        status: "REJECTED",
        currentRevisionNo: 1,
        entityType: "INDIVIDUAL",
        rejectionReason: "서류가 흐립니다",
        resolved: false,
      },
    });
    const user = userEvent.setup();
    renderOffice(<OfficeReviewScreen />);
    expect(await screen.findByText("서류가 흐립니다")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "재신청 시작" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/office/start"));
  });

  it("회수되면 사유와 시각과 별도 소명이 없다는 안내를 보여준다", async () => {
    setMockOfficeState({
      registration: {
        registrationId: 31,
        status: "REVOKED",
        currentRevisionNo: 2,
        entityType: "INDIVIDUAL",
        revocationReason: "허위 서류",
        revokedAt: "2026-11-09T10:00:00+09:00",
      },
    });
    const user = userEvent.setup();
    renderOffice(<OfficeReviewScreen />);
    expect(await screen.findByText("허위 서류")).not.toBeNull();
    expect(screen.getByText("2026-11-09 10:00")).not.toBeNull();
    expect(screen.getByText(/새로 인증을 신청해 다시 확인받을 수 있습니다/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "새 신청 시작" }));
    expect(navigation.push).toHaveBeenCalledWith("/office/start");
  });

  it("인증이 완료되면 대표는 구독·결제 또는 직원 요청으로 이동하고 직원은 상태만 확인한다", async () => {
    setMockOfficeState({
      registration: {
        registrationId: 31,
        status: "APPROVED",
        currentRevisionNo: 1,
        entityType: "INDIVIDUAL",
      },
    });
    const view = renderOffice(<OfficeReviewScreen />, { role: "OWNER" });
    expect((await screen.findByRole("link", { name: "구독·결제 시작" })).getAttribute("href")).toBe(
      "/billing",
    );
    expect(screen.getByRole("link", { name: "직원 초대·참여 승인" }).getAttribute("href")).toBe(
      "/members/requests",
    );
    view.unmount();
    renderOffice(<OfficeReviewScreen />, { role: "AGENT" });
    expect((await screen.findByRole("link", { name: "이용 상태 확인" })).getAttribute("href")).toBe(
      "/access",
    );
    expect(screen.queryByRole("link", { name: "구독·결제 시작" })).toBeNull();
    expect(screen.queryByRole("link", { name: "직원 초대·참여 승인" })).toBeNull();
  });
});
