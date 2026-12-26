import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  GUEST_LINK_NOTICE_APPROVER_1_1,
  GUEST_LINK_NOTICE_CUSTOMER_1_1,
  GUEST_LINK_CONSENT_APPROVER_1_0,
  GUEST_LINK_CONSENT_CUSTOMER_1_0,
} from "@/shared/legal/documents/notices";
import { GET } from "./route";

function get(termsCode: string, version: string) {
  return GET(new Request(`http://localhost/legal/source/${termsCode}/${version}`), {
    params: Promise.resolve({ termsCode, version }),
  });
}

describe("비회원 링크 필수 동의 원문 게시", () => {
  it.each([
    [
      "GUEST_LINK_CONSENT_CUSTOMER",
      GUEST_LINK_CONSENT_CUSTOMER_1_0,
      "edcee8229218fa31a5ec467e25221fcc3788e0273d04d5d0b30cb0a30336d734",
    ],
    [
      "GUEST_LINK_CONSENT_APPROVER",
      GUEST_LINK_CONSENT_APPROVER_1_0,
      "70aa3fecc09f3284aecdc51d9a13843d91624a092449f72158b44044ea782f74",
    ],
  ])("%s 1.0 응답 바이트의 SHA-256은 서버 카탈로그 해시와 같다", async (code, body, hash) => {
    const response = await get(code, "1.0");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.toString("utf8")).toBe(body);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(hash);
  });

  it.each([
    [
      "GUEST_LINK_NOTICE_CUSTOMER",
      GUEST_LINK_NOTICE_CUSTOMER_1_1,
      "1e3f9990f0299cc67d14c4b5e9c3acdc948267caee1eec8ec2655433af01b850",
    ],
    [
      "GUEST_LINK_NOTICE_APPROVER",
      GUEST_LINK_NOTICE_APPROVER_1_1,
      "10fd213a95e4d61999e791d20f5b1569dfd145ac7f5bbb36bacd2ce3d047d7b5",
    ],
  ])(
    "%s 1.1 고지 원문 응답 바이트의 SHA-256은 서버 카탈로그 해시와 같다",
    async (code, body, hash) => {
      const response = await get(code, "1.1");
      expect(response.status).toBe(200);
      const bytes = Buffer.from(await response.arrayBuffer());
      expect(bytes.toString("utf8")).toBe(body);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(hash);
    },
  );

  it("등록되지 않은 버전은 404다", async () => {
    expect((await get("GUEST_LINK_CONSENT_CUSTOMER", "1.1")).status).toBe(404);
  });
});
