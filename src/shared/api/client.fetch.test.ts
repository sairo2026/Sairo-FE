// @vitest-environment jsdom
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import { ApiContractError, ApiError, ApiNetworkError } from "./api-error";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import { announceSessionChange } from "@/shared/session/session-broadcast";
import { setSessionRecoveryHandler, setStepUpHandler, subscribeApiAuthEvents } from "./auth-events";
import type { ApiAuthEvent } from "./auth-events";
import { apiFetch, createRequestId, parseRetryAfter, withQuery } from "./client";
import { toErrorScreenKind } from "./error-kind";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  server.resetHandlers();
  setStepUpHandler(null);
  setSessionRecoveryHandler(null);
  document.cookie = "XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
});

afterAll(() => {
  stopServer();
});

const FAST_RETRY = { attempts: 2, baseDelayMs: 1 };

async function catchError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("오류가 발생해야 한다");
}

describe("apiFetch 성공 응답", () => {
  it("JSON 본문을 돌려주고 요청 ID 헤더와 쿠키 포함 설정을 붙인다", async () => {
    let requestId: string | null = null;
    server.use(
      http.get("/api/ping", ({ request }) => {
        requestId = request.headers.get("X-Request-Id");
        return HttpResponse.json({ ok: true });
      }),
    );
    await expect(apiFetch("/api/ping")).resolves.toEqual({ ok: true });
    expect(requestId).toMatch(/^[\w-]{8,}$/);
  });

  it("모든 요청에 빌드 식별 헤더(8자리 16진수 또는 dev)를 붙인다", async () => {
    let build: string | null = null;
    server.use(
      http.get("/api/ping", ({ request }) => {
        build = request.headers.get("X-Sairo-Client-Build");
        return HttpResponse.json({ ok: true });
      }),
    );
    await apiFetch("/api/ping");
    expect(build).toMatch(/^([0-9a-f]{8}|dev)$/);
  });

  it("204는 undefined를 돌려준다", async () => {
    server.use(http.post("/api/empty", () => new HttpResponse(null, { status: 204 })));
    await expect(apiFetch("/api/empty", { method: "POST" })).resolves.toBeUndefined();
  });

  it("본문 없는 200 승인 응답은 한 번의 요청으로 완료된다", async () => {
    let calls = 0;
    server.use(
      http.post("/api/approve", () => {
        calls++;
        return new HttpResponse(null, { status: 200 });
      }),
    );
    await expect(apiFetch("/api/approve", { method: "POST" })).resolves.toBeUndefined();
    expect(calls).toBe(1);
  });

  it("필수 응답 스키마가 있으면 빈 본문을 계약 오류로 처리한다", async () => {
    server.use(http.get("/api/typed", () => new HttpResponse(null, { status: 200 })));
    await expect(
      apiFetch("/api/typed", { schema: z.object({ count: z.number() }) }),
    ).rejects.toBeInstanceOf(ApiContractError);
  });

  it("비어 있지 않은 잘못된 JSON은 성공 처리하지 않는다", async () => {
    server.use(http.get("/api/invalid", () => new HttpResponse("invalid", { status: 200 })));
    // 여전히 성공으로 처리하지 않는다. 일반 예외 대신 계약 오류로 알려, 변경 요청이 결과 미확정으로 다뤄지게 한다.
    await expect(apiFetch("/api/invalid")).rejects.toBeInstanceOf(ApiContractError);
  });

  it("스키마를 주면 응답을 검증하고 어긋나면 계약 오류를 던진다", async () => {
    server.use(http.get("/api/typed", () => HttpResponse.json({ count: "많음" })));
    const error = await catchError(
      apiFetch("/api/typed", { schema: z.object({ count: z.number() }) }),
    );
    expect(error).toBeInstanceOf(ApiContractError);
    expect((error as ApiContractError).issues[0]).toContain("count");
  });

  it("요청 ID는 호출마다 다르다", () => {
    expect(createRequestId()).not.toBe(createRequestId());
  });
});

describe("FormData 본문", () => {
  function captureFetch() {
    const sent: { body: unknown; headers: Record<string, string> | undefined }[] = [];
    const baseFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method !== undefined) {
        sent.push({ body: init.body, headers: init.headers as Record<string, string> });
      }
      return baseFetch(input, init);
    });
    return sent;
  }

  it("FormData는 JSON으로 바꾸지 않고 Content-Type을 지정하지 않는다", async () => {
    const sent = captureFetch();
    server.use(http.post("/api/upload", () => HttpResponse.json({ ok: true })));
    const form = new FormData();
    form.append("evidenceType", "BROKERAGE_LICENSE");
    await expect(apiFetch("/api/upload", { method: "POST", body: form })).resolves.toEqual({
      ok: true,
    });
    vi.unstubAllGlobals();
    expect(sent[0]?.body).toBe(form);
    expect(sent[0]?.headers && "Content-Type" in sent[0].headers).toBe(false);
  });

  it("객체 본문은 계속 JSON으로 보낸다", async () => {
    const sent = captureFetch();
    server.use(http.post("/api/json", () => HttpResponse.json({ ok: true })));
    await apiFetch("/api/json", { method: "POST", body: { a: 1 } });
    vi.unstubAllGlobals();
    expect(sent[0]?.body).toBe('{"a":1}');
    expect(sent[0]?.headers?.["Content-Type"]).toBe("application/json");
  });
});

describe("CSRF와 변경 요청 헤더", () => {
  it("변경 요청에는 쿠키의 토큰을 X-XSRF-TOKEN으로 보낸다", async () => {
    document.cookie = "XSRF-TOKEN=token%2F1; path=/";
    let header: string | null = null;
    server.use(
      http.post("/api/things", ({ request }) => {
        header = request.headers.get("X-XSRF-TOKEN");
        return HttpResponse.json({});
      }),
    );
    await apiFetch("/api/things", { method: "POST", body: { a: 1 } });
    expect(header).toBe("token/1");
  });

  it("CSRF 쿠키가 없으면 공개 조회로 쿠키를 먼저 받은 뒤 변경 요청을 보낸다", async () => {
    const order: string[] = [];
    let header: string | null = null;
    server.use(
      http.get("/api/terms", () => {
        order.push("GET /api/terms");
        document.cookie = "XSRF-TOKEN=primed; path=/";
        return HttpResponse.json({ items: [] });
      }),
      http.post("/api/things", ({ request }) => {
        order.push("POST /api/things");
        header = request.headers.get("X-XSRF-TOKEN");
        return HttpResponse.json({});
      }),
    );
    await apiFetch("/api/things", { method: "POST", body: { a: 1 } });
    expect(order).toEqual(["GET /api/terms", "POST /api/things"]);
    expect(header).toBe("primed");
  });

  it("CSRF 쿠키가 있으면 먼저 조회하지 않는다", async () => {
    document.cookie = "XSRF-TOKEN=token1; path=/";
    const primed = vi.fn();
    server.use(
      http.get("/api/terms", () => {
        primed();
        return HttpResponse.json({ items: [] });
      }),
      http.post("/api/things", () => HttpResponse.json({})),
    );
    await apiFetch("/api/things", { method: "POST", body: { a: 1 } });
    expect(primed).not.toHaveBeenCalled();
  });

  it("조회 요청에는 CSRF 헤더를 보내지 않는다", async () => {
    document.cookie = "XSRF-TOKEN=token1; path=/";
    let header: string | null = "unset";
    server.use(
      http.get("/api/things", ({ request }) => {
        header = request.headers.get("X-XSRF-TOKEN");
        return HttpResponse.json({});
      }),
    );
    await apiFetch("/api/things");
    expect(header).toBeNull();
  });

  it("본문은 JSON으로 보내고 멱등키를 변경 요청에만 붙인다", async () => {
    let contentType: string | null = null;
    let idempotency: string | null = null;
    server.use(
      http.post("/api/things", ({ request }) => {
        contentType = request.headers.get("Content-Type");
        idempotency = request.headers.get("Idempotency-Key");
        return HttpResponse.json({});
      }),
    );
    await apiFetch("/api/things", { method: "POST", body: { a: 1 }, idempotencyKey: "key-1" });
    expect(contentType).toBe("application/json");
    expect(idempotency).toBe("key-1");
  });
});

describe("공통 오류 응답 파싱", () => {
  it("코드·메시지·추적 ID·필드 오류 코드를 읽는다", async () => {
    server.use(
      http.post("/api/forms", () =>
        mockErrors.validation([{ field: "email", code: "FORMAT", message: "형식이 다릅니다" }]),
      ),
    );
    const error = await catchError(apiFetch("/api/forms", { method: "POST", body: {} }));
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(400);
    expect(apiError.code).toBe("INVALID_REQUEST");
    expect(apiError.traceId).toBe("mock-trace-0001");
    expect(apiError.fieldErrors).toEqual([
      { field: "email", code: "FORMAT", message: "형식이 다릅니다" },
    ]);
    expect(apiError.requestId).toBeTruthy();
  });

  it("429는 본문의 retryAfterSeconds를 읽는다", async () => {
    server.use(http.get("/api/limited", () => mockErrors.rateLimited(42)));
    const error = (await catchError(apiFetch("/api/limited"))) as ApiError;
    expect(error.isRateLimited).toBe(true);
    expect(error.retryAfterSeconds).toBe(42);
  });

  it("429 본문에 값이 없으면 Retry-After 헤더를 쓴다", async () => {
    server.use(
      http.get("/api/limited", () =>
        HttpResponse.json(
          { code: "RATE_LIMITED", message: "많음" },
          { status: 429, headers: { "Retry-After": "7" } },
        ),
      ),
    );
    const error = (await catchError(apiFetch("/api/limited"))) as ApiError;
    expect(error.retryAfterSeconds).toBe(7);
  });

  it("방문 신청 한도 초과의 한도 정보와 인증번호 남은 횟수와 버전 충돌의 현재 버전을 읽는다", async () => {
    server.use(
      http.post("/api/quota", () =>
        HttpResponse.json(
          {
            code: "VISIT_REQUEST_QUOTA_EXCEEDED",
            message: "한도 초과",
            quotaScope: "APPROVAL",
            limit: 10,
            current: null,
            retryAfterSeconds: 60,
          },
          { status: 429 },
        ),
      ),
      http.post("/api/verify", () =>
        HttpResponse.json(
          { code: "VERIFICATION_CODE_INVALID", message: "틀림", remainingAttempts: 3 },
          { status: 422 },
        ),
      ),
      http.patch("/api/versioned", () => mockErrors.versionConflict(5)),
    );
    const quota = (await catchError(apiFetch("/api/quota", { method: "POST" }))) as ApiError;
    expect(quota.details.quotaScope).toBe("APPROVAL");
    expect(quota.details.limit).toBe(10);
    expect(quota.details.current).toBeNull();
    const verify = (await catchError(apiFetch("/api/verify", { method: "POST" }))) as ApiError;
    expect(verify.remainingAttempts).toBe(3);
    const conflict = (await catchError(
      apiFetch("/api/versioned", { method: "PATCH" }),
    )) as ApiError;
    expect(conflict.currentVersion).toBe(5);
  });

  it("권한 제한 안내의 actionUrl을 읽는다", async () => {
    server.use(
      http.get("/api/work", () =>
        errorResponse(403, "FORBIDDEN", "권한이 없습니다.", { actionUrl: "/billing" }),
      ),
    );
    const error = (await catchError(apiFetch("/api/work", { skipAuthEvents: true }))) as ApiError;
    expect(error.actionUrl).toBe("/billing");
  });

  it("형식이 다른 오류 본문은 알 수 없는 오류로 처리한다", async () => {
    server.use(http.get("/api/odd", () => new HttpResponse("<html>", { status: 500 })));
    const error = (await catchError(apiFetch("/api/odd", { retry: false }))) as ApiError;
    expect(error.code).toBe("UNKNOWN_ERROR");
    expect(error.status).toBe(500);
  });
});

describe("요청 뒤 세션 전환", () => {
  it.each(["사무소", "다시 로그인"])(
    "%s 후 도착한 401이 새 화면을 만료시키지 않는다",
    async (change) => {
      const listener = vi.fn();
      const stop = subscribeApiAuthEvents(listener);
      server.use(
        http.get("/api/work", () => {
          if (change === "사무소") forgetConfirmedSessionPrincipalInTab("member");
          else announceSessionChange({ type: "signed-in", scope: "member" });
          return mockErrors.unauthenticated();
        }),
      );
      try {
        await expect(apiFetch("/api/work")).rejects.toMatchObject({ status: 401 });
        expect(listener).not.toHaveBeenCalled();
      } finally {
        stop();
      }
    },
  );
  it("다른 영역의 로그인은 원래 요청의 만료를 가리지 않는다", async () => {
    const listener = vi.fn();
    const stop = subscribeApiAuthEvents(listener);
    server.use(
      http.get("/api/ops/work", () => {
        forgetConfirmedSessionPrincipalInTab("member");
        return mockErrors.unauthenticated();
      }),
    );
    try {
      await expect(apiFetch("/api/ops/work")).rejects.toMatchObject({ status: 401 });
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({ type: "session-expired", scope: "operator" }),
      );
    } finally {
      stop();
    }
  });
  it.each(["member", "operator"] as const)(
    "%s 본인 확인 중 세션이 바뀌면 쓰기 요청을 반복하지 않는다",
    async (scope) => {
      const path = scope === "operator" ? "/api/ops/work" : "/api/work";
      let sends = 0;
      server.use(
        http.post(path, () => {
          sends++;
          return scope === "operator" ? mockErrors.unauthenticated() : mockErrors.stepUpRequired();
        }),
      );
      const handle = vi.fn(async () => {
        forgetConfirmedSessionPrincipalInTab(scope);
        return true;
      });
      if (scope === "member") setStepUpHandler(handle);
      else setSessionRecoveryHandler(handle);
      const listener = vi.fn();
      const stop = subscribeApiAuthEvents(listener);
      try {
        await expect(apiFetch(path, { method: "POST" })).rejects.toMatchObject({ status: 401 });
        expect(handle).toHaveBeenCalledTimes(1);
        expect(sends).toBe(1);
        expect(listener).not.toHaveBeenCalled();
      } finally {
        stop();
      }
    },
  );
  it("새 회원의 세션에서 이전 회원의 일시 오류를 재시도하지 않는다", async () => {
    let sends = 0;
    server.use(
      http.get("/api/work", () => {
        sends++;
        forgetConfirmedSessionPrincipalInTab("member");
        return new HttpResponse(null, { status: 503 });
      }),
    );
    await expect(apiFetch("/api/work", { retry: FAST_RETRY })).rejects.toMatchObject({
      status: 503,
    });
    expect(sends).toBe(1);
  });
});

describe("전역 인증 이벤트", () => {
  it("401 UNAUTHENTICATED는 세션 만료 이벤트를 알린다", async () => {
    const events: ApiAuthEvent[] = [];
    const unsubscribe = subscribeApiAuthEvents((event) => events.push(event));
    server.use(http.get("/api/work", () => mockErrors.unauthenticated()));
    await catchError(apiFetch("/api/work"));
    unsubscribe();
    expect(events.map((event) => event.type)).toEqual(["session-expired"]);
  });

  it("로그인 실패 401은 세션 만료로 보지 않는다", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeApiAuthEvents(listener);
    server.use(http.post("/api/auth/login", () => mockErrors.invalidCredentials()));
    await catchError(apiFetch("/api/auth/login", { method: "POST", body: {} }));
    unsubscribe();
    expect(listener).not.toHaveBeenCalled();
  });

  it("403 RECONSENT_REQUIRED는 재동의 이벤트를 알린다", async () => {
    const events: ApiAuthEvent[] = [];
    const unsubscribe = subscribeApiAuthEvents((event) => events.push(event));
    server.use(http.get("/api/work", () => mockErrors.reconsentRequired()));
    await catchError(apiFetch("/api/work"));
    unsubscribe();
    expect(events.map((event) => event.type)).toEqual(["reconsent-required"]);
  });

  it("403 OFFICE_WRITE_RESTRICTED는 읽기 전용 이벤트를 알리고 이유를 안내한다", async () => {
    const events: ApiAuthEvent[] = [];
    const unsubscribe = subscribeApiAuthEvents((event) => events.push(event));
    server.use(
      http.post("/api/tasks", () =>
        errorResponse(403, "OFFICE_WRITE_RESTRICTED", "읽기만 가능한 사무소입니다."),
      ),
    );
    const error = await catchError(apiFetch("/api/tasks", { method: "POST", body: {} }));
    unsubscribe();
    expect(events.map((event) => event.type)).toEqual(["office-restricted"]);
    expect((error as ApiError).isOfficeWriteRestricted).toBe(true);
  });

  it("skipAuthEvents를 주면 이벤트를 알리지 않는다", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeApiAuthEvents(listener);
    server.use(http.get("/api/work", () => mockErrors.unauthenticated()));
    await catchError(apiFetch("/api/work", { skipAuthEvents: true }));
    unsubscribe();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("재인증(STEP_UP_REQUIRED) 처리", () => {
  it("재인증에 성공하면 같은 요청을 한 번 다시 보낸다", async () => {
    let calls = 0;
    server.use(
      http.post("/api/payment-method", () => {
        calls += 1;
        return calls === 1 ? mockErrors.stepUpRequired() : HttpResponse.json({ changed: true });
      }),
    );
    const handler = vi.fn().mockResolvedValue(true);
    setStepUpHandler(handler);
    await expect(apiFetch("/api/payment-method", { method: "POST" })).resolves.toEqual({
      changed: true,
    });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(calls).toBe(2);
  });

  it("재인증 뒤 다시 보낼 때 본문과 If-Match, 요청 ID를 그대로 유지한다", async () => {
    const sent: { body: unknown; ifMatch: string | null; requestId: string | null }[] = [];
    server.use(
      http.post("/api/ops/import-support-requests/7/execute", async ({ request }) => {
        sent.push({
          body: await request.json(),
          ifMatch: request.headers.get("If-Match"),
          requestId: request.headers.get("X-Request-Id"),
        });
        return sent.length === 1 ? mockErrors.stepUpRequired() : HttpResponse.json({ ok: true });
      }),
    );
    setStepUpHandler(vi.fn().mockResolvedValue(true));
    await apiFetch("/api/ops/import-support-requests/7/execute", {
      method: "POST",
      body: { reason: "확인" },
      headers: { "If-Match": "3" },
    });
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ body: { reason: "확인" }, ifMatch: "3" });
    expect(sent[0]?.requestId).toMatch(/^[\w-]{8,}$/);
    expect(sent[1]).toEqual(sent[0]);
  });

  it("재인증을 취소하면 원래 오류를 던진다", async () => {
    server.use(http.post("/api/payment-method", () => mockErrors.stepUpRequired()));
    setStepUpHandler(vi.fn().mockResolvedValue(false));
    const error = (await catchError(
      apiFetch("/api/payment-method", { method: "POST" }),
    )) as ApiError;
    expect(error.isStepUpRequired).toBe(true);
  });

  it("재인증 뒤에도 401이면 다시 묻지 않는다", async () => {
    server.use(http.post("/api/payment-method", () => mockErrors.stepUpRequired()));
    const handler = vi.fn().mockResolvedValue(true);
    setStepUpHandler(handler);
    await catchError(apiFetch("/api/payment-method", { method: "POST" }));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("skipStepUp이면 처리기를 부르지 않는다", async () => {
    server.use(http.post("/api/auth/step-up/password", () => mockErrors.stepUpRequired()));
    const handler = vi.fn().mockResolvedValue(true);
    setStepUpHandler(handler);
    await catchError(apiFetch("/api/auth/step-up/password", { method: "POST", skipStepUp: true }));
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("재시도와 시간 초과", () => {
  it("조회는 서버 오류(503)와 연결 실패에 한해 재시도한다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/flaky", () => {
        calls += 1;
        if (calls === 1) return mockErrors.maintenance();
        if (calls === 2) return HttpResponse.error();
        return HttpResponse.json({ ok: true });
      }),
    );
    await expect(apiFetch("/api/flaky", { retry: FAST_RETRY })).resolves.toEqual({ ok: true });
    expect(calls).toBe(3);
  });

  it("서버가 retryable=false를 주면 조회라도 503을 자동으로 다시 보내지 않는다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/no-retry", () => {
        calls += 1;
        return HttpResponse.json(
          { code: "SERVICE_UNAVAILABLE", message: "x", retryable: false },
          { status: 503 },
        );
      }),
    );
    await catchError(apiFetch("/api/no-retry", { retry: FAST_RETRY }));
    expect(calls).toBe(1);
  });

  it("서버가 기다릴 시간(Retry-After)을 알려 주면 짧은 간격으로 자동 재전송하지 않는다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/wait", () => {
        calls += 1;
        return HttpResponse.json(
          { code: "SERVICE_UNAVAILABLE", message: "x" },
          { status: 503, headers: { "Retry-After": "5" } },
        );
      }),
    );
    await catchError(apiFetch("/api/wait", { retry: FAST_RETRY }));
    expect(calls).toBe(1);
  });

  it("Retry-After가 HTTP 날짜 형식이어도 남은 초로 읽는다", () => {
    const now = Date.parse("Wed, 21 Oct 2026 07:28:00 GMT");
    expect(parseRetryAfter("Wed, 21 Oct 2026 07:28:30 GMT", now)).toBe(30);
    expect(parseRetryAfter("12", now)).toBe(12);
    expect(parseRetryAfter("soon", now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
  });

  it("재시도 횟수를 넘으면 마지막 오류를 던진다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/down", () => {
        calls += 1;
        return mockErrors.maintenance();
      }),
    );
    const error = (await catchError(apiFetch("/api/down", { retry: FAST_RETRY }))) as ApiError;
    expect(error.status).toBe(503);
    expect(calls).toBe(3);
  });

  it("조회라도 4xx와 429는 재시도하지 않는다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/limited", () => {
        calls += 1;
        return mockErrors.rateLimited(5);
      }),
    );
    await catchError(apiFetch("/api/limited", { retry: FAST_RETRY }));
    expect(calls).toBe(1);
  });

  it("변경 요청은 실패해도 다시 보내지 않는다", async () => {
    let calls = 0;
    server.use(
      http.post("/api/charge", () => {
        calls += 1;
        return mockErrors.maintenance();
      }),
    );
    await catchError(apiFetch("/api/charge", { method: "POST", retry: FAST_RETRY }));
    expect(calls).toBe(1);
  });

  it("retry: false이면 조회도 한 번만 보낸다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/once", () => {
        calls += 1;
        return mockErrors.maintenance();
      }),
    );
    await catchError(apiFetch("/api/once", { retry: false }));
    expect(calls).toBe(1);
  });

  it("본문에 추적 번호가 없으면 X-Trace-Id 헤더를, 503이면 Retry-After를 읽는다", async () => {
    server.use(
      http.get("/api/gateway", () =>
        HttpResponse.json(
          { code: "SERVICE_UNAVAILABLE", message: "x" },
          {
            status: 503,
            headers: { "X-Trace-Id": "00000000-0000-4000-8000-000000000003", "Retry-After": "5" },
          },
        ),
      ),
    );
    const error = (await catchError(apiFetch("/api/gateway", { retry: false }))) as ApiError;
    expect(error.traceId).toBe("00000000-0000-4000-8000-000000000003");
    expect(error.retryAfterSeconds).toBe(5);
    expect(error.retryable).toBeUndefined();
  });

  it("503 대기 시간은 5분으로 제한하고 양수가 아닌 값은 없는 값으로 본다", async () => {
    server.use(
      http.get("/api/long", () =>
        HttpResponse.json(
          { code: "SERVICE_UNAVAILABLE", message: "x", retryAfterSeconds: 3600 },
          { status: 503 },
        ),
      ),
      http.get("/api/header-long", () =>
        HttpResponse.json(
          { code: "SERVICE_UNAVAILABLE", message: "x" },
          { status: 503, headers: { "Retry-After": "900" } },
        ),
      ),
      http.get("/api/negative", () =>
        HttpResponse.json(
          { code: "SERVICE_UNAVAILABLE", message: "x", retryAfterSeconds: -5 },
          { status: 503, headers: { "Retry-After": "Wed, 21 Oct 2015 07:28:00 GMT" } },
        ),
      ),
    );
    const read = async (path: string) =>
      ((await catchError(apiFetch(path, { retry: false }))) as ApiError).retryAfterSeconds;
    expect(await read("/api/long")).toBe(300);
    expect(await read("/api/header-long")).toBe(300);
    expect(await read("/api/negative")).toBeUndefined();
  });

  it("본문과 헤더가 서로 다른 대기 시간을 주면 더 긴 쪽을 따르고, 본문 전체가 어긋나도 형식이 맞는 재시도 정보는 남긴다", async () => {
    server.use(
      http.get("/api/both", () =>
        HttpResponse.json(
          { code: "SERVICE_UNAVAILABLE", message: "x", retryAfterSeconds: 5 },
          { status: 503, headers: { "Retry-After": "30" } },
        ),
      ),
      http.get("/api/partial", () =>
        HttpResponse.json(
          { message: "x", retryable: false, retryAfterSeconds: 20, code: 5 },
          { status: 503 },
        ),
      ),
    );
    const both = (await catchError(apiFetch("/api/both", { retry: false }))) as ApiError;
    expect(both.retryAfterSeconds).toBe(30);
    server.use(
      http.get("/api/partial-both", () =>
        HttpResponse.json(
          { message: "x", code: 5, retryAfterSeconds: 5 },
          { status: 503, headers: { "Retry-After": "30" } },
        ),
      ),
    );
    const partialBoth = (await catchError(
      apiFetch("/api/partial-both", { retry: false }),
    )) as ApiError;
    expect(partialBoth.retryAfterSeconds).toBe(30);
    const partial = (await catchError(apiFetch("/api/partial", { retry: false }))) as ApiError;
    expect(partial.retryable).toBe(false);
    expect(partial.retryAfterSeconds).toBe(20);
  });

  it("서버가 retryable을 주면 읽고, 형식이 맞지 않으면 알 수 없음으로 둔다", async () => {
    server.use(
      http.get("/api/yes", () =>
        HttpResponse.json({ code: "X", message: "m", retryable: true }, { status: 504 }),
      ),
      http.get("/api/bad", () =>
        HttpResponse.json({ code: "X", message: "m", retryable: "yes" }, { status: 409 }),
      ),
    );
    const yes = (await catchError(apiFetch("/api/yes", { retry: false }))) as ApiError;
    const bad = (await catchError(apiFetch("/api/bad", { retry: false }))) as ApiError;
    expect(yes.retryable).toBe(true);
    expect(bad.retryable).toBeUndefined();
  });

  it("연결 실패는 네트워크 오류로 던진다", async () => {
    server.use(http.get("/api/offline", () => HttpResponse.error()));
    const error = await catchError(apiFetch("/api/offline", { retry: false }));
    expect(error).toBeInstanceOf(ApiNetworkError);
    expect(toErrorScreenKind(error)).toBe("network");
  });

  it("응답 본문을 읽다 연결이 끊기면 연결 오류로 던진다", async () => {
    server.use(
      http.post("/api/body-cut", () => {
        const body = new ReadableStream({
          start(controller) {
            controller.error(new TypeError("network error"));
          },
        });
        return new HttpResponse(body, {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
    const error = (await catchError(
      apiFetch("/api/body-cut", { method: "POST", body: {} }),
    )) as ApiNetworkError;
    expect(error).toBeInstanceOf(ApiNetworkError);
    // 변경 요청은 서버가 처리했을 수 있어 "연결하지 못함"이 아니라 결과 미확정으로 알린다.
    expect(error.kind).toBe("timeout");
    expect(toErrorScreenKind(error)).toBe("timeout");
  });

  it("조회 요청의 본문 읽기 중 끊김은 연결 오류로 알린다", async () => {
    server.use(
      http.get("/api/body-cut-get", () => {
        const body = new ReadableStream({
          start(controller) {
            controller.error(new TypeError("network error"));
          },
        });
        return new HttpResponse(body, {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
    const error = (await catchError(
      apiFetch("/api/body-cut-get", { retry: false }),
    )) as ApiNetworkError;
    expect(error.kind).toBe("network");
  });

  it("시간이 지나면 시간 초과 오류로 던진다", async () => {
    server.use(
      http.get("/api/slow", async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return HttpResponse.json({});
      }),
    );
    const error = (await catchError(
      apiFetch("/api/slow", { timeoutMs: 20, retry: false }),
    )) as ApiNetworkError;
    expect(error).toBeInstanceOf(ApiNetworkError);
    expect(error.kind).toBe("timeout");
  });

  it("onTimeout: false이면 시간 초과 뒤에는 다시 보내지 않고, 503과 연결 실패는 그대로 다시 보낸다", async () => {
    let slowCalls = 0;
    let flakyCalls = 0;
    server.use(
      http.get("/api/slow-once", async () => {
        slowCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 200));
        return HttpResponse.json({});
      }),
      http.get("/api/flaky-slow-read", () => {
        flakyCalls += 1;
        if (flakyCalls === 1) return mockErrors.maintenance();
        if (flakyCalls === 2) return HttpResponse.error();
        return HttpResponse.json({ ok: true });
      }),
    );
    const error = (await catchError(
      apiFetch("/api/slow-once", { timeoutMs: 20, retry: { ...FAST_RETRY, onTimeout: false } }),
    )) as ApiNetworkError;
    expect(error).toBeInstanceOf(ApiNetworkError);
    expect(error.kind).toBe("timeout");
    // 서버에 닿은 요청이 끝나기를 기다린 뒤 센다.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(slowCalls).toBe(1);
    await expect(
      apiFetch("/api/flaky-slow-read", { retry: { ...FAST_RETRY, onTimeout: false } }),
    ).resolves.toEqual({ ok: true });
    expect(flakyCalls).toBe(3);
  });

  it("onTimeout을 정하지 않은 조회는 시간 초과 뒤에도 다시 보낸다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/slow-retry", async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 200));
        return HttpResponse.json({});
      }),
    );
    await catchError(apiFetch("/api/slow-retry", { timeoutMs: 20, retry: FAST_RETRY }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(calls).toBe(3);
  });

  it("호출자가 취소하면 재시도하지 않고 취소 오류로 던진다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/cancel", async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 100));
        return HttpResponse.json({});
      }),
    );
    const controller = new AbortController();
    const pending = catchError(apiFetch("/api/cancel", { signal: controller.signal }));
    setTimeout(() => controller.abort(), 10);
    const error = (await pending) as ApiNetworkError;
    expect(error.kind).toBe("aborted");
    expect(calls).toBe(1);
  });
});

describe("withQuery와 오류 화면 분류", () => {
  it("값이 없는 항목은 빼고 배열은 쉼표로 잇는다", () => {
    expect(
      withQuery("/api/properties", {
        page: 0,
        size: 25,
        status: ["ACTIVE", "DRAFT"],
        q: undefined,
      }),
    ).toBe("/api/properties?page=0&size=25&status=ACTIVE%2CDRAFT");
    expect(withQuery("/api/a?x=1", { y: 2 })).toBe("/api/a?x=1&y=2");
    expect(withQuery("/api/a", { status: [] })).toBe("/api/a");
  });

  it("상태 코드로 오류 화면 종류를 정한다", () => {
    const make = (status: number) => new ApiError(status, { code: "X", message: "m" });
    expect(toErrorScreenKind(make(401))).toBe("unauthenticated");
    expect(toErrorScreenKind(make(403))).toBe("forbidden");
    expect(toErrorScreenKind(make(404))).toBe("not-found");
    expect(toErrorScreenKind(make(429))).toBe("rate-limited");
    expect(toErrorScreenKind(make(503))).toBe("unavailable");
    for (const status of [400, 402, 409, 410, 413, 422]) {
      expect(toErrorScreenKind(make(status))).toBe("rejected");
    }
    // 408은 서버가 응답을 기다리다 끊은 요청이라 처리 여부를 알 수 없다(시간 초과 안내).
    expect(toErrorScreenKind(make(408))).toBe("timeout");
    for (const status of [500, 502, 504]) expect(toErrorScreenKind(make(status))).toBe("server");
    expect(toErrorScreenKind(new Error("x"))).toBe("server");
  });
});
