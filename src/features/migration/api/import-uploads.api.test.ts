import { ApiContractError } from "@/shared/api/client";
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AlreadySplittingError,
  OtherSessionUploadError,
  PART_RETRY_DELAYS_MS,
  cancelImportUpload,
  sendLargeFile,
} from "./import-uploads.api";
import type { ImportUpload } from "./import-uploads.api";

const PART = 1000;
const SIZE = 2500;
const bytes = Uint8Array.from({ length: SIZE }, (_, index) => index % 251);
const delays = [...PART_RETRY_DELAYS_MS];

function upload(change: Partial<ImportUpload> = {}): ImportUpload {
  return {
    uploadId: 31,
    sessionId: 7,
    fileName: "합성.csv",
    targetType: "CUSTOMER",
    status: "UPLOADING",
    size: SIZE,
    partBytes: PART,
    partCount: 3,
    receivedParts: [],
    ...change,
  };
}

type Call = { method: string; path: string; init: RequestInit };
let calls: Call[] = [];
let reply: (call: Call) => Response | Promise<Response>;

beforeAll(() => {
  PART_RETRY_DELAYS_MS.splice(0, delays.length, 1, 1);
});
afterAll(() => {
  PART_RETRY_DELAYS_MS.splice(0, PART_RETRY_DELAYS_MS.length, ...delays);
});
beforeEach(() => {
  calls = [];
  vi.stubGlobal("document", { cookie: "XSRF-TOKEN=token" });
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    if (input.endsWith("/launch-availability")) {
      return Response.json({
        memberSignup: true,
        officeAdmission: true,
        customerIntake: true,
        customerEmailVerification: true,
      });
    }
    if (input.endsWith("/subprocessing-consent?view=access")) {
      return Response.json({ enabled: true, open: true, canManage: true, restricted: false });
    }
    const call = { method: init.method ?? "GET", path: input, init };
    calls.push(call);
    return reply(call);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function send(change: Partial<Parameters<typeof sendLargeFile>[0]> = {}) {
  return sendLargeFile({
    file: new File([bytes], "합성.csv"),
    targetType: "CUSTOMER",
    sessionId: 7,
    chunkBytes: PART,
    checkLimits: async () => {},
    asStaff: false,
    signal: new AbortController().signal,
    idempotencyKey: "start-1",
    onHashed: vi.fn(),
    onUpload: vi.fn(),
    onProgress: vi.fn(),
    ...change,
  });
}

const partCalls = () => calls.filter(({ path }) => path.includes("/parts/"));

describe("큰 파일 조각 올리기", () => {
  it.each([
    { uploadId: 32 },
    { targetType: "PROPERTY" },
    { size: SIZE + 1 },
    { partBytes: 4_000_001, partCount: 1 },
    { partCount: 2 },
    { receivedParts: [-1] },
    { receivedParts: [0, 0] },
    { receivedParts: [3] },
    { receivedParts: [1.5] },
  ])("재개 정보가 일치하지 않으면 후속 요청을 보내지 않는다 %o", async (change) => {
    reply = () => Response.json(upload(change));
    const onUpload = vi.fn();
    await expect(send({ uploadId: 31, onUpload })).rejects.toBeInstanceOf(ApiContractError);
    expect(onUpload).not.toHaveBeenCalled();
    expect(calls.map((call) => call.method)).toEqual(["GET"]);
  });
  it.each(["parts", "complete"])(
    "다른 창이 먼저 끝내 %s 요청이 거절되면 내용이 다르다고 하지 않고 서버 상태를 따른다",
    async (step) => {
      let status = "SPLITTING";
      reply = ({ method, path }) => {
        if (path.includes(`/${step}`))
          return Response.json({ code: "INVALID_TRANSITION", message: "" }, { status: 409 });
        if (method === "PUT") return new Response(null, { status: 204 });
        return Response.json(upload(method === "GET" ? { status } : {}));
      };
      await expect(send()).resolves.toMatchObject({ uploadId: 31, status: "SPLITTING" });
      // 아직 받는 중인데 거절했으면 앞서 받은 내용과 다른 것이다.
      status = "UPLOADING";
      await expect(send()).rejects.toMatchObject({ status: 409 });
    },
  );

  it("이미 나누고 있는 올리기는 취소 요청을 보내지 않는다", async () => {
    reply = () => Response.json(upload({ status: "SPLITTING" }));
    await expect(cancelImportUpload(31)).rejects.toBeInstanceOf(AlreadySplittingError);
    expect(calls.map(({ method }) => method)).toEqual(["GET"]);
  });

  it("마지막 조각 뒤 전송 정책이 바뀌면 완료를 요청하지 않는다", async () => {
    reply = ({ method }) =>
      method === "PUT" ? new Response(null, { status: 204 }) : Response.json(upload());
    let allowed = true;
    await expect(
      send({
        checkLimits: async () => {
          if (!allowed) throw new Error("지원 중단");
          allowed = false;
        },
      }),
    ).rejects.toThrow("지원 중단");
    expect(partCalls()).toHaveLength(3);
    expect(calls.some(({ path }) => path.endsWith("/complete"))).toBe(false);
  });

  it.each([undefined, 31])(
    "확장자가 바뀐 접수에는 전송이나 완료 요청을 하지 않는다 %s",
    async (uploadId) => {
      reply = () => Response.json(upload({ fileName: "원본.XLS", receivedParts: [0, 1, 2] }));
      await expect(send({ uploadId })).rejects.toBeInstanceOf(ApiContractError);
      expect(calls).toHaveLength(1);
    },
  );

  it("같은 형식이면 이름 변경과 대소문자 차이는 허용하되 완료 응답의 형식 변경은 거절한다", async () => {
    reply = ({ path }) =>
      Response.json(
        upload({
          fileName: path.endsWith("/complete") ? "자료.xls" : "자료.CSV",
          receivedParts: [0, 1, 2],
        }),
      );
    await expect(send()).rejects.toBeInstanceOf(ApiContractError);
    expect(calls).toHaveLength(2);
  });

  it("완료 응답에서 다른 묶음으로 바뀌면 저장하지 않는다", async () => {
    reply = ({ path }) =>
      Response.json(
        upload(
          path.endsWith("/complete")
            ? { status: "SPLITTING", sessionId: 8 }
            : { receivedParts: [0, 1, 2] },
        ),
      );
    await expect(send()).rejects.toBeInstanceOf(ApiContractError);
  });
  it("원본을 그대로 나누어 보내고, 나누기를 시작한 응답의 상태를 그대로 쓴다", async () => {
    reply = ({ method, path }) => {
      if (method === "PUT") return new Response(null, { status: 204 });
      if (path.endsWith("/complete")) {
        return Response.json(upload({ status: "SPLITTING", receivedParts: [0, 1, 2] }));
      }
      return Response.json(upload(), { status: 201 });
    };
    const result = await send();
    expect(result.status).toBe("SPLITTING");
    expect(calls.every(({ method }) => method !== "GET")).toBe(true);
    expect(new Headers(calls[0]?.init.headers).get("idempotency-key")).toBe("start-1");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      fileName: "합성.csv",
      size: SIZE,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      targetType: "CUSTOMER",
      sessionId: 7,
    });
    const received: Buffer[] = [];
    for (const [index, { path, init }] of partCalls().entries()) {
      expect(path).toBe(`/api/import-uploads/31/parts/${index}`);
      expect(new Headers(init.headers).get("content-type")).toBe("application/octet-stream");
      received.push(Buffer.from(await (init.body as Blob).arrayBuffer()));
    }
    expect(received.map(({ length }) => length)).toEqual([1000, 1000, 500]);
    expect(Buffer.concat(received).equals(Buffer.from(bytes))).toBe(true);
  });

  it("서버가 이미 받은 조각은 다시 보내지 않는다", async () => {
    reply = ({ method, path }) => {
      if (method === "PUT") return new Response(null, { status: 204 });
      if (path.endsWith("/complete")) return Response.json(upload({ status: "SPLITTING" }));
      return Response.json(upload({ receivedParts: [0, 2] }));
    };
    await send();
    expect(partCalls().map(({ path }) => path)).toEqual(["/api/import-uploads/31/parts/1"]);
  });

  it("잠깐 끊긴 조각은 다시 보내고, 거절된 조각은 다시 보내지 않는다", async () => {
    let failures = 2;
    reply = ({ method, path }) => {
      if (path.endsWith("/parts/0") && failures-- > 0) throw new TypeError("network");
      if (path.endsWith("/parts/1")) {
        return Response.json({ code: "INVALID_TRANSITION", message: "다른 내용" }, { status: 409 });
      }
      if (method === "PUT") return new Response(null, { status: 204 });
      return Response.json(upload());
    };
    await expect(send()).rejects.toMatchObject({ status: 409 });
    expect(partCalls().map(({ path }) => path.slice(-1))).toEqual(["0", "0", "0", "1"]);
  });

  it("자리가 없어 거절된 조각은 서버가 알려 준 시간 뒤 같은 조각부터 다시 보내고, 시간이 없으면 멈춘다", async () => {
    let busy = 3;
    reply = ({ method, path }) => {
      if (path.endsWith("/parts/0") && busy-- > 0) {
        return Response.json(
          { code: "RATE_LIMITED", message: "잠시 뒤", retryAfterSeconds: 0.001 },
          { status: 429 },
        );
      }
      if (path.endsWith("/parts/1")) {
        return Response.json({ code: "RATE_LIMITED", message: "요청이 많음" }, { status: 429 });
      }
      if (method === "PUT") return new Response(null, { status: 204 });
      return Response.json(upload());
    };
    const steps: string[] = [];
    await expect(
      send({ onProgress: ({ phase }: { phase: string }) => void steps.push(phase) }),
    ).rejects.toMatchObject({ status: 429 });
    expect(partCalls().map(({ path }) => path.slice(-1))).toEqual(["0", "0", "0", "0", "1"]);
    // 기다리는 동안에는 기다린다고 알리고, 다시 보낼 때는 전송 중으로 돌아간다.
    expect(steps.filter((step) => step === "waiting")).toHaveLength(3);
    expect(steps.at(-1)).toBe("sending");
  });

  it("이어 올릴 때는 상태부터 읽고, 이미 끝난 파일은 새로 올리지 않는다", async () => {
    reply = () => Response.json(upload({ status: "COMPLETED", receivedParts: [0, 1, 2] }));
    const result = await send({ uploadId: 31 });
    expect(result.status).toBe("COMPLETED");
    expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /api/import-uploads/31",
    ]);
  });

  it("시트를 골라야 하는 파일은 고르기 전에 나누기를 부르지 않는다", async () => {
    const waiting = upload({
      status: "FAILED",
      failureCode: "SHEET_REQUIRED",
      retryable: true,
      receivedParts: [0, 1, 2],
      sheetNames: ["고객", "예전 고객"],
    });
    reply = () => Response.json(waiting);
    expect(await send({ uploadId: 31 })).toMatchObject({ sheetNames: ["고객", "예전 고객"] });
    expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /api/import-uploads/31",
    ]);
  });

  it("다른 묶음에서 올리던 파일이면 조각을 보내지 않고 그 묶음을 알려 준다", async () => {
    reply = () => Response.json(upload({ sessionId: 3 }));
    const error = await send().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OtherSessionUploadError);
    expect(error).toMatchObject({ sessionId: 3 });
    expect(partCalls()).toHaveLength(0);
  });

  it("올리는 중에 끊으면 남은 조각과 나누기 요청을 보내지 않는다", async () => {
    const controller = new AbortController();
    reply = ({ method }) => {
      if (method === "PUT") {
        controller.abort();
        return new Response(null, { status: 204 });
      }
      return Response.json(upload());
    };
    await expect(send({ signal: controller.signal })).rejects.toBeDefined();
    expect(partCalls()).toHaveLength(1);
    expect(calls.some(({ path }) => path.endsWith("/complete"))).toBe(false);
  });
});
