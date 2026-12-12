// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  acquireEnterpriseInquiryKey,
  completeEnterpriseInquiryKey,
} from "./enterprise-inquiry-key";

const body = {
  companyName: "시험 업체",
  contactName: "시험 담당자",
  contactEmail: "sales@example.test",
  contactPhone: "01012345678",
  branchCount: 2,
  expectedSeats: 15,
  migrationNeeded: true,
  content: "도입을 문의합니다.",
  acknowledgedNoticeVersion: "1",
  acknowledgedNoticeHash: "a".repeat(64),
};

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  let queue: Promise<unknown> = Promise.resolve();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request<T>(_name: string, callback: () => T) {
        const operation = queue.then(callback);
        queue = operation.catch(() => undefined);
        return operation;
      },
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "locks");
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("동시에 같은 문의를 제출하면 키를 공유하고 문의 원문은 저장하지 않는다", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
  const [first, second] = await Promise.all([
    acquireEnterpriseInquiryKey(body),
    acquireEnterpriseInquiryKey({ ...body }),
  ]);
  expect(first).toEqual(second);
  expect(first.expiresAt - now()).toBe(24 * 60 * 60 * 1000);
  const changed = await acquireEnterpriseInquiryKey({ ...body, expectedSeats: 16 });
  expect(changed.id).not.toBe(first.id);
  const saved = JSON.stringify(Object.values(localStorage));
  expect(saved).toContain(first.id);
  expect(saved).not.toContain(body.contactEmail);
  expect(saved).not.toContain(body.contactPhone);
  expect(saved).not.toContain(body.content);

  await completeEnterpriseInquiryKey(first);
  expect((await acquireEnterpriseInquiryKey(body)).id).not.toBe(first.id);
  expect((await acquireEnterpriseInquiryKey({ ...body, expectedSeats: 16 })).id).toBe(changed.id);
  now.mockReturnValue(first.expiresAt);
  expect((await acquireEnterpriseInquiryKey({ ...body, expectedSeats: 16 })).id).not.toBe(
    changed.id,
  );
});
