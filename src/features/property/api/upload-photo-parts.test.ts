import { createHash } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { uploadPhotoParts } from "./upload-photo-parts";

vi.hoisted(() => {
  vi.stubEnv("NEXT_PUBLIC_PROPERTY_PHOTO_PARTS_ENABLED", "true");
});

afterAll(() => {
  vi.unstubAllEnvs();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const root = "/api/properties/501/photos/uploads";
const photo = {
  photoId: 7,
  objectKey: "properties/501/sample.jpg",
  description: "거실",
  sortOrder: 1,
  officeId: 2,
  updatedAt: "2026-12-27T12:00:00+09:00",
  version: 2,
  url: "https://storage.example.com/sample",
  urlExpiresAt: "2026-12-27T12:10:00+09:00",
};

function setup(size = 4_000_001) {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 8191) bytes[i] = i % 251;
  const file = new File([bytes], "sample.jpg", { type: "image/jpeg" });
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("document", { cookie: "XSRF-TOKEN=token%2Bvalue" });
  const upload = new AbortController();
  const session = new AbortController();
  const send = () =>
    uploadPhotoParts(
      501,
      file,
      "  거실  ",
      upload.signal,
      session.signal,
      () => !session.signal.aborted,
    );
  return { send, bytes, request, upload, session };
}

function empty() {
  return new Response(null, { status: 204 });
}

describe("매물 사진 분할 전송", () => {
  it.each([4_000_001, 10 * 1024 * 1024])(
    "%i바이트 원본을 그대로 나누고 완료 응답만 재확인한다",
    async (size) => {
      const { send, bytes, request } = setup(size);
      let attempts = 0;
      request.mockImplementation(async (url) => {
        if (String(url).includes("/parts/")) return empty();
        if (attempts++ === 0) throw new TypeError("network");
        return Response.json(photo, { status: 201 });
      });
      await expect(send()).resolves.toEqual(photo);
      const parts = Math.ceil(size / 3_145_728);
      expect(request).toHaveBeenCalledTimes(parts + 2);
      const keys = new Set<string | null>();
      const received: Buffer[] = [];
      for (const [index, [url, init]] of request.mock.calls.entries()) {
        const headers = new Headers(init?.headers);
        keys.add(headers.get("Idempotency-Key"));
        expect(headers.get("X-XSRF-TOKEN")).toBe("token+value");
        expect(headers.get("X-Request-Id")).toBeTruthy();
        expect(init).toMatchObject({ method: "POST", credentials: "include" });
        if (index < parts) {
          expect(url).toBe(root + "/parts/" + index + "?size=" + size);
          expect(headers.get("content-type")).toBe("application/octet-stream");
          const body = init?.body;
          if (!(body instanceof Blob)) throw new Error("사진 조각 본문 누락");
          expect(body.size).toBe(Math.min(3_145_728, size - index * 3_145_728));
          received.push(Buffer.from(await body.arrayBuffer()));
        } else {
          expect(url).toBe(root + "/complete");
          expect(headers.get("content-type")).toBe("application/json");
          expect(JSON.parse(String(init?.body))).toEqual({
            size,
            sha256: createHash("sha256").update(bytes).digest("hex"),
            description: "거실",
          });
        }
      }
      expect(keys.size).toBe(1);
      expect([...keys][0]).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(Buffer.concat(received).equals(bytes)).toBe(true);
    },
  );

  it.each([4_000_000, 10 * 1024 * 1024 + 1])("%i바이트는 분할 전송하지 않는다", async (size) => {
    const { send, request } = setup(size);
    await expect(send()).rejects.toThrow(RangeError);
    expect(request).not.toHaveBeenCalled();
  });

  it.each([400, 404, 429, 408, 500, 503])(
    "완료 요청이 %i이면 재등록 없이 미완료 데이터 정리만 요청한다",
    async (status) => {
      const { send, request } = setup();
      request
        .mockResolvedValueOnce(empty())
        .mockResolvedValueOnce(empty())
        .mockResolvedValueOnce(
          status === 408 || status >= 500
            ? Response.json(
                { code: "UPLOAD_FAILED", message: "사진 전송에 실패했습니다.", retryable: false },
                { status },
              )
            : new Response(null, { status }),
        )
        .mockResolvedValueOnce(empty());
      await expect(send()).rejects.toMatchObject({ status });
      expect(request.mock.calls.map(([url]) => url)).toEqual([
        root + "/parts/0?size=4000001",
        root + "/parts/1?size=4000001",
        root + "/complete",
        root + "/cancel",
      ]);
      expect(request.mock.calls[3]?.[1]?.body).toBeUndefined();
      const keys = request.mock.calls.map(([, init]) =>
        new Headers(init?.headers).get("Idempotency-Key"),
      );
      expect(new Set(keys).size).toBe(1);
    },
  );

  it("첫 조각 도중 세션이 바뀌면 이후의 전송과 취소를 새 세션에서 하지 않는다", async () => {
    const { send, session, request } = setup();
    request.mockImplementationOnce(async () => {
      session.abort();
      return empty();
    });
    await expect(send()).rejects.toMatchObject({ name: "AbortError" });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("사용자 중단 시 같은 세션으로 취소만 요청한다", async () => {
    const { send, upload, request } = setup();
    request
      .mockImplementationOnce(async () => {
        upload.abort();
        return empty();
      })
      .mockResolvedValueOnce(empty());
    await expect(send()).rejects.toMatchObject({ name: "AbortError" });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]?.[0]).toBe(root + "/cancel");
    expect(request.mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
  });
});
