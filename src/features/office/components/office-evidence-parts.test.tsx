// @vitest-environment jsdom
import { HttpResponse, http } from "msw";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMockOfficeState, setMockOfficeState } from "@/mocks/handlers/office";
import { errorResponse } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import { openMockUploadLimits, resetMockUploadLimits } from "@/mocks/upload-limits";
import {
  confirmLegalNotice,
  recordRequests,
  stopRecordingRequests,
} from "@/shared/testing/legal-notice";
import { renderOffice } from "@/shared/testing/office-render";
import { OfficeEvidenceScreen } from "./office-evidence-screen";

const uploadDocumentParts = vi.hoisted(() => vi.fn());
const replace = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/upload-document-parts", () => ({ uploadDocumentParts }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace }),
  usePathname: () => "/office/register/evidence",
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
beforeEach(() => {
  openMockUploadLimits();
  setMockOfficeState({
    registration: {
      registrationId: 31,
      status: "DRAFT",
      currentRevisionNo: 1,
      entityType: "INDIVIDUAL",
    },
  });
});
afterEach(() => {
  cleanup();
  resetMockUploadLimits();
  server.resetHandlers();
  stopRecordingRequests();
  resetMockOfficeState();
  uploadDocumentParts.mockReset();
});
afterAll(() => {
  stopServer();
});

const LABELS = ["중개사무소 개설등록증", "중개사무소 사업자등록증", "공인중개사 자격증"];

async function submit(size: number) {
  const user = userEvent.setup();
  const sent = recordRequests("POST", /^\/api\/office-registrations\/31\/evidence$/);
  renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
  const files = LABELS.map((label) => {
    const file = new File(["x"], `${label}.pdf`, { type: "application/pdf" });
    Object.defineProperty(file, "size", { value: size });
    return file;
  });
  if (size > 4_000_000) await screen.findByText(/한 장당 최대 10MB까지/);
  for (const [index, label] of LABELS.entries()) {
    await user.upload(screen.getByLabelText(label), files[index] as File);
  }
  await confirmLegalNotice(user, "사무소 대표로서 위 내용을 확인했습니다.");
  await user.click(screen.getByRole("button", { name: "등록" }));
  return { files, sent };
}

describe("큰 사무소 증빙", () => {
  it("합계가 한 요청을 넘으면 모두 나눠 보내고 종류와 번호를 같은 순서로 제출한다", async () => {
    let release: (ids: number[]) => void = () => {};
    uploadDocumentParts.mockReturnValue(new Promise((resolve) => (release = resolve)));
    const { files, sent } = await submit(10 * 1024 * 1024);
    expect(await screen.findByText(/끝날 때까지 이 화면을 닫지 마세요/)).not.toBeNull();
    release([11, 12, 13]);
    await waitFor(() => expect(sent.count()).toBe(1));
    expect(uploadDocumentParts.mock.calls).toEqual([
      ["/api/office-registrations/31/evidence-uploads", files],
    ]);
    const [fields] = await sent.fields();
    expect(fields?.uploadId).toEqual(["11", "12", "13"]);
    expect(fields?.evidenceType).toEqual([
      "BROKERAGE_LICENSE",
      "BUSINESS_CERTIFICATE",
      "REPRESENTATIVE_QUALIFICATION",
    ]);
    expect(fields?.file).toBeUndefined();
  });

  it("제출 응답을 놓쳐도 세 증빙이 모두 저장됐으면 심사 상태로 넘어간다", async () => {
    uploadDocumentParts.mockResolvedValue([11, 12, 13]);
    const checked: string[] = [];
    let submitted = 0;
    server.use(
      http.post("/api/office-registrations/31/evidence", () => {
        submitted += 1;
        return submitted === 1
          ? HttpResponse.error()
          : errorResponse(409, "INVALID_TRANSITION", "이미 제출했습니다.");
      }),
      http.get("/api/office-registrations/31/evidence-uploads/:uploadId", ({ params }) => {
        checked.push(String(params.uploadId));
        return HttpResponse.json({ status: "COMPLETED" });
      }),
    );
    await submit(10 * 1024 * 1024);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/office/review"));
    expect(submitted).toBe(2);
    expect(checked).toEqual(["11", "12", "13"]);
  });

  it("한 요청에 담기면 나누지 않는다", async () => {
    const { sent } = await submit(1_000_000);
    await waitFor(() => expect(sent.count()).toBe(1));
    expect(uploadDocumentParts).not.toHaveBeenCalled();
  });

  it("서로 다른 증빙에 같은 파일을 고르면 제출하지 않고 알린다", async () => {
    uploadDocumentParts.mockResolvedValue([11, 12, 11]);
    const { sent } = await submit(5_000_000);
    expect(await screen.findByText(/서로 다른 증빙에 같은 파일을 선택했습니다/)).not.toBeNull();
    expect(sent.count()).toBe(0);
  });
});
