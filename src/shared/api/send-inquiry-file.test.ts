import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { z } from "zod";
import { ApiError, ApiNetworkError } from "./client";
import { sendInquiryFile } from "./send-inquiry-file";

const session = vi.hoisted(() => ({ epoch: 0 }));
const uploadDocumentParts = vi.hoisted(() => vi.fn());
vi.mock("./upload-document-parts", () => ({ uploadDocumentParts }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/client", async (load) => ({ ...(await load<object>()), apiFetch }));
vi.mock("@/shared/session/session-principal", async (load) => ({
  ...(await load<object>()),
  readTabPrincipalEpoch: () => session.epoch,
}));

const path = "/api/support-inquiries/11";
const pdf = (size: number) =>
  new File([new Uint8Array(size)], "등기부.pdf", { type: "application/pdf" });
const schema = z.string();
const sent = () => apiFetch.mock.calls.at(-1)?.[1] as { body: FormData; timeoutMs: number };
const busy = () => new ApiError(429, { code: "RATE_LIMITED", message: "", retryAfterSeconds: 2 });

beforeEach(() => {
  session.epoch = 0;
  uploadDocumentParts.mockReset().mockResolvedValue([31]);
  apiFetch.mockReset().mockResolvedValue("완료");
});

describe("문의 첨부 보내기", () => {
  it("요청 하나에 담기는 파일은 지금처럼 그대로 보내고, 저장을 1분까지 기다린다", async () => {
    await sendInquiryFile(path, pdf(4_000_000), "member", schema);
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch.mock.calls[0]?.[0]).toBe(`${path}/attachments`);
    expect([...sent().body.keys()]).toEqual(["file"]);
    expect(sent().timeoutMs).toBe(60_000);
    expect(uploadDocumentParts).not.toHaveBeenCalled();
  });

  it("넘는 파일은 나눠 올린 번호와 원래 이름을 보낸다", async () => {
    const file = pdf(4_000_001);
    await sendInquiryFile(path, file, "operator", schema);
    expect(uploadDocumentParts).toHaveBeenCalledWith(
      `${path}/attachment-uploads`,
      [file],
      "operator",
    );
    expect(sent().timeoutMs).toBe(60_000);
    expect([...sent().body.entries()]).toEqual([
      ["uploadId", "31"],
      ["fileName", "등기부.pdf"],
    ]);
  });

  it("제출 응답을 놓쳤지만 서버에 저장됐으면 성공으로 끝낸다", async () => {
    apiFetch
      .mockRejectedValueOnce(new ApiNetworkError("timeout"))
      .mockRejectedValueOnce(new ApiError(409, { code: "INVALID_TRANSITION", message: "" }))
      .mockResolvedValueOnce({ status: "COMPLETED" });
    await sendInquiryFile(path, pdf(4_000_001), "member", schema);
    expect(apiFetch.mock.calls.map(([target]) => target)).toEqual([
      `${path}/attachments`,
      `${path}/attachments`,
      `${path}/attachment-uploads/31`,
    ]);
  });

  it("마지막 제출이 밀리면 기다려 다시 보내되 그사이 계정이 바뀌면 보내지 않는다", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    apiFetch.mockRejectedValueOnce(busy());
    const done = sendInquiryFile(path, pdf(4_000_001), "member", schema);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(done).resolves.toBe("완료");
    expect(apiFetch).toHaveBeenCalledTimes(2);

    apiFetch.mockClear().mockRejectedValueOnce(busy());
    const stopped = expect(
      sendInquiryFile(path, pdf(4_000_001), "member", schema),
    ).rejects.toMatchObject({ kind: "aborted" });
    await vi.advanceTimersByTimeAsync(1_000);
    session.epoch += 1;
    await vi.advanceTimersByTimeAsync(1_000);
    await stopped;
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });
});
