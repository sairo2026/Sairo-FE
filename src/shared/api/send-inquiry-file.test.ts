import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ApiError } from "./client";
import { sendInquiryFile } from "./send-inquiry-file";

const session = vi.hoisted(() => ({ epoch: 0 }));
const uploadDocumentParts = vi.hoisted(() => vi.fn());
vi.mock("./upload-document-parts", () => ({ uploadDocumentParts }));
vi.mock("@/shared/session/session-principal", async (load) => ({
  ...(await load<object>()),
  readTabPrincipalEpoch: () => session.epoch,
}));

const path = "/api/support-inquiries/11";
const pdf = (size: number) =>
  new File([new Uint8Array(size)], "등기부.pdf", { type: "application/pdf" });
const busy = () => new ApiError(429, { code: "RATE_LIMITED", message: "", retryAfterSeconds: 2 });

beforeEach(() => {
  session.epoch = 0;
  uploadDocumentParts.mockReset().mockResolvedValue([31]);
});

describe("문의 첨부 보내기", () => {
  it("요청 하나에 담기는 파일은 지금처럼 그대로 보낸다", async () => {
    const submit = vi.fn(async (form: FormData) => form);
    const form = await sendInquiryFile(path, pdf(4_000_000), "member", submit);
    expect([...form.keys()]).toEqual(["file"]);
    expect(uploadDocumentParts).not.toHaveBeenCalled();
  });

  it("넘는 파일은 나눠 올린 번호와 원래 이름을 보낸다", async () => {
    const file = pdf(4_000_001);
    const form = await sendInquiryFile(path, file, "operator", async (sent) => sent);
    expect(uploadDocumentParts).toHaveBeenCalledWith(
      `${path}/attachment-uploads`,
      [file],
      "operator",
    );
    expect([...form.entries()]).toEqual([
      ["uploadId", "31"],
      ["fileName", "등기부.pdf"],
    ]);
  });

  it("마지막 제출이 밀리면 기다려 다시 보내되 그사이 계정이 바뀌면 보내지 않는다", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const submit = vi.fn().mockRejectedValueOnce(busy()).mockResolvedValue("완료");
    const done = sendInquiryFile(path, pdf(4_000_001), "member", submit);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(done).resolves.toBe("완료");
    expect(submit).toHaveBeenCalledTimes(2);

    submit.mockClear().mockRejectedValueOnce(busy());
    const stopped = expect(
      sendInquiryFile(path, pdf(4_000_001), "member", submit),
    ).rejects.toMatchObject({ kind: "aborted" });
    await vi.advanceTimersByTimeAsync(1_000);
    session.epoch += 1;
    await vi.advanceTimersByTimeAsync(1_000);
    await stopped;
    expect(submit).toHaveBeenCalledTimes(1);
  });
});
