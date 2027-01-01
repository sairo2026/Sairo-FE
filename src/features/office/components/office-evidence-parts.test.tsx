// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resetMockOfficeState } from "@/mocks/handlers/office";
import { server, startMockServer } from "@/mocks/server";
import {
  confirmLegalNotice,
  recordRequests,
  stopRecordingRequests,
} from "@/shared/testing/legal-notice";
import { renderOffice } from "@/shared/testing/office-render";
import { OfficeEvidenceScreen } from "./office-evidence-screen";

const uploadDocumentParts = vi.hoisted(() => {
  vi.stubEnv("NEXT_PUBLIC_DOCUMENT_PARTS_ENABLED", "true");
  return vi.fn();
});
vi.mock("@/shared/api/upload-document-parts", () => ({ uploadDocumentParts }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/office/register/evidence",
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  stopRecordingRequests();
  resetMockOfficeState();
  uploadDocumentParts.mockReset();
});
afterAll(() => {
  stopServer();
  vi.unstubAllEnvs();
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
  for (const [index, label] of LABELS.entries()) {
    await user.upload(screen.getByLabelText(label), files[index] as File);
  }
  await confirmLegalNotice(user, "사무소 대표로서 위 내용을 확인했습니다.");
  await user.click(screen.getByRole("button", { name: "등록" }));
  return { files, sent };
}

describe("큰 사무소 증빙", () => {
  it("합계가 한 요청을 넘으면 모두 나눠 보내고 종류와 번호를 같은 순서로 제출한다", async () => {
    uploadDocumentParts
      .mockResolvedValueOnce(11)
      .mockResolvedValueOnce(12)
      .mockResolvedValueOnce(13);
    const { files, sent } = await submit(10 * 1024 * 1024);
    await waitFor(() => expect(sent.count()).toBe(1));
    expect(uploadDocumentParts.mock.calls).toEqual(
      files.map((file) => ["/api/office-registrations/31/evidence-uploads", file]),
    );
    const [fields] = await sent.fields();
    expect(fields?.uploadId).toEqual(["11", "12", "13"]);
    expect(fields?.evidenceType).toEqual([
      "BROKERAGE_LICENSE",
      "BUSINESS_CERTIFICATE",
      "REPRESENTATIVE_QUALIFICATION",
    ]);
    expect(fields?.file).toBeUndefined();
  });

  it("한 요청에 담기면 나누지 않는다", async () => {
    const { sent } = await submit(1_000_000);
    await waitFor(() => expect(sent.count()).toBe(1));
    expect(uploadDocumentParts).not.toHaveBeenCalled();
  });

  it("서로 다른 증빙에 같은 파일을 고르면 제출하지 않고 알린다", async () => {
    uploadDocumentParts.mockResolvedValue(11);
    const { sent } = await submit(5_000_000);
    expect(await screen.findByText(/서로 다른 증빙에 같은 파일을 선택했습니다/)).not.toBeNull();
    expect(sent.count()).toBe(0);
  });
});
