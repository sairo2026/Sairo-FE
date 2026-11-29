// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MARKETING_BODY } from "@/shared/legal/documents/marketing";
import { PRIVACY_BODY_1_0 } from "@/shared/legal/documents/previous/privacy-1-0";
import { SUBSCRIPTION_TERMS_BODY_1_0 } from "@/shared/legal/documents/previous/subscription-terms-1-0";
import { TERMS_BODY_1_0 } from "@/shared/legal/documents/previous/terms-1-0";
import { PRIVACY_BODY } from "@/shared/legal/documents/privacy";
import { SUBSCRIPTION_TERMS_BODY } from "@/shared/legal/documents/subscription-terms";
import { TERMS_BODY } from "@/shared/legal/documents/terms";
import { GET } from "./route";

function get(termsCode: string, version: string) {
  return GET(new Request(`http://localhost/legal/source/${termsCode}/${version}`), {
    params: Promise.resolve({ termsCode, version }),
  });
}

function sha256(bytes: ArrayBuffer) {
  return createHash("sha256").update(Buffer.from(bytes)).digest("hex");
}

describe("약관 원문 해시 점검용 원문", () => {
  it.each([
    ["TOS", "1.1", TERMS_BODY],
    ["TOS", "1.0", TERMS_BODY_1_0],
    ["PRIVACY", "1.1", PRIVACY_BODY],
    ["PRIVACY", "1.0", PRIVACY_BODY_1_0],
    ["SUBSCRIPTION_PURCHASE", "1.1", SUBSCRIPTION_TERMS_BODY],
    ["SUBSCRIPTION_PURCHASE", "1.0", SUBSCRIPTION_TERMS_BODY_1_0],
    ["MARKETING", "1.0", MARKETING_BODY],
  ])("%s %s는 화면 값을 채우지 않은 본문 상수를 그대로 돌려준다", async (code, version, body) => {
    const response = await get(code, version);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.text()).toBe(body);
  });

  it("응답 바이트의 SHA-256은 서버 약관 카탈로그가 등록한 값과 같은 방식으로 계산된다", async () => {
    const terms = await get("TOS", "1.1");
    expect(sha256(await terms.arrayBuffer())).toBe(
      "2a9fae7a75eef01efdce8b33cc7a195fa74c92bc762c683472152ff480c5ef94",
    );
    const marketing = await get("MARKETING", "1.0");
    expect(sha256(await marketing.arrayBuffer())).toBe(
      "d0822e7880f278f5cf0b65f0f0ea63cd4530390c93813deedf780fa49d315dff",
    );
  });

  it.each([
    ["TOS", "0.9"],
    ["REFUND", "1.0"],
    ["CARD_REGISTRATION", "1.0"],
    ["GUEST_LINK_NOTICE_APPROVER", "1.0"],
  ])("원문 상수가 없는 %s %s는 404이고 캐시하지 않는다", async (code, version) => {
    const response = await get(code, version);
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
