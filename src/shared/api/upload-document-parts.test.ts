import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { uploadDocumentParts } from "./upload-document-parts";

const session = vi.hoisted(() => ({ epoch: 0 }));
vi.mock("@/shared/session/session-principal", async (load) => ({
  ...(await load<object>()),
  readTabPrincipalEpoch: () => session.epoch,
}));

const PART = 3 * 1024 * 1024;
const root = "/api/contracts/9/document-uploads";
const request = vi.fn<typeof fetch>();

function setup(size: number, received: number[] = []) {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 8191) bytes[i] = i % 251;
  const file = new File([bytes], "홍길동 계약서.PDF", { type: "application/pdf" });
  const started = () =>
    Response.json(
      {
        uploadId: 7,
        status: "UPLOADING",
        size,
        partBytes: PART,
        partCount: Math.ceil(size / PART),
        receivedParts: received,
        expiresAt: "2027-01-02T12:00:00+09:00",
      },
      { status: 201 },
    );
  return { bytes, file, started };
}

const empty = () => new Response(null, { status: 204 });
const error = (status: number, code: string) =>
  Response.json({ code, message: "오류", traceId: "t" }, { status });
const sentParts = () =>
  request.mock.calls
    .filter(([, init]) => init?.method === "PUT")
    .map(([url]) => String(url).split("/").at(-1));

beforeEach(() => {
  session.epoch = 0;
  request.mockReset();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("document", { cookie: "XSRF-TOKEN=token" });
});
afterEach(() => vi.unstubAllGlobals());

describe("서류 나눠 올리기", () => {
  it("원본을 그대로 나누고 파일 이름은 보내지 않는다", async () => {
    const { bytes, file, started } = setup(20 * 1024 * 1024);
    request.mockImplementation(async (_, init) => (init?.method === "POST" ? started() : empty()));
    await expect(uploadDocumentParts(root, [file])).resolves.toEqual([7]);
    const [start, ...parts] = request.mock.calls;
    expect(JSON.parse(String(start?.[1]?.body))).toEqual({
      fileName: "file.pdf",
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(parts.map(([url]) => String(url))).toEqual(
      Array.from({ length: 7 }, (_, index) => `${root}/7/parts/${index}`),
    );
    const received = await Promise.all(
      parts.map(async ([, init]) => Buffer.from(await (init?.body as Blob).arrayBuffer())),
    );
    expect(Buffer.concat(received).equals(Buffer.from(bytes))).toBe(true);
  });

  it("서버가 이미 받은 조각은 건너뛴다", async () => {
    const { file, started } = setup(PART * 2 + 1, [0, 2]);
    request.mockImplementation(async (_, init) => (init?.method === "POST" ? started() : empty()));
    await uploadDocumentParts(root, [file]);
    expect(sentParts()).toEqual(["1"]);
  });

  it("끊긴 조각은 한 번만 다시 보내고 거절은 다시 보내지 않는다", async () => {
    const { file, started } = setup(PART + 1);
    let failures = 1;
    request.mockImplementation(async (_, init) => {
      if (init?.method === "POST") return started();
      if (failures-- > 0) throw new TypeError("network");
      return empty();
    });
    await uploadDocumentParts(root, [file]);
    expect(sentParts()).toEqual(["0", "0", "1"]);

    request.mockClear();
    request.mockImplementation(async (_, init) =>
      init?.method === "POST" ? started() : error(409, "INVALID_TRANSITION"),
    );
    await expect(uploadDocumentParts(root, [file])).rejects.toMatchObject({ status: 409 });
    expect(sentParts()).toEqual(["0"]);
  });

  it("자리가 없다는 429는 알려 준 시간 뒤 같은 조각을 다시 보내고, 시간이 없는 429는 멈춘다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => void vi.useRealTimers());
    const { file, started } = setup(PART + 1);
    const busy = (seconds?: number) =>
      Response.json(
        { code: "RATE_LIMITED", message: "", traceId: "t", retryAfterSeconds: seconds },
        { status: 429 },
      );
    let refusals = 2;
    request.mockImplementation(async (_, init) => {
      if (init?.method === "POST") return started();
      return refusals-- > 0 ? busy(2) : empty();
    });
    const done = uploadDocumentParts(root, [file]);
    await vi.waitFor(() => expect(sentParts()).toEqual(["0"]));
    await vi.advanceTimersByTimeAsync(1_900);
    expect(sentParts()).toEqual(["0"]);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(done).resolves.toEqual([7]);
    expect(sentParts()).toEqual(["0", "0", "0", "1"]);

    request.mockClear();
    request.mockImplementation(async () => busy());
    await expect(uploadDocumentParts(root, [file])).rejects.toMatchObject({ status: 429 });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["계약서.01012345678", "application/pdf", "file.pdf"],
    ["홍길동.JPEG", "image/jpeg", "file.jpeg"],
    ["사진", "image/png", "file.png"],
  ])("허용 확장자가 아닌 이름 조각은 보내지 않는다 (%s)", async (name, type, sent) => {
    const { started } = setup(PART + 1);
    request.mockImplementation(async (_, init) => (init?.method === "POST" ? started() : empty()));
    await uploadDocumentParts(root, [new File([new Uint8Array(PART + 1)], name, { type })]);
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body)).fileName).toBe(sent);
  });

  it("여러 파일 사이에 계정이 바뀌면 다음 파일을 시작하지 않는다", async () => {
    const { file, started } = setup(1);
    request.mockImplementation(async (_, init) => {
      if (init?.method === "POST") return started();
      session.epoch += 1;
      return empty();
    });
    await expect(uploadDocumentParts(root, [file, file])).rejects.toMatchObject({
      kind: "aborted",
    });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("서버가 시작을 404로 거절하면 큰 파일을 올릴 수 없다고 알린다", async () => {
    const { file } = setup(PART + 1);
    request.mockImplementation(async () => error(404, "RESOURCE_NOT_FOUND"));
    await expect(uploadDocumentParts(root, [file])).rejects.toMatchObject({
      status: 404,
      code: "LARGE_UPLOAD_UNAVAILABLE",
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("보내는 동안 계정이 바뀌면 남은 조각을 보내지 않는다", async () => {
    const { file, started } = setup(PART * 2 + 1);
    request.mockImplementation(async (_, init) => {
      if (init?.method === "POST") return started();
      session.epoch += 1;
      return empty();
    });
    await expect(uploadDocumentParts(root, [file])).rejects.toMatchObject({ kind: "aborted" });
    expect(sentParts()).toEqual(["0"]);
  });
});
