// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CARD_NOTICE_COPY } from "@/features/billing/model/legal-copy";
import {
  APPROVER_VISIBLE_INFO_NOTICE,
  approverNoticeLines,
  customerNoticeLines,
} from "@/features/visit/model/legal-copy";
import { MARKETING_BODY } from "@/shared/legal/documents/marketing";
import {
  CARD_REGISTRATION_NOTICE_1_0,
  GUEST_LINK_NOTICE_APPROVER_1_0,
  GUEST_LINK_NOTICE_CUSTOMER_1_0,
  GUEST_LINK_NOTICE_APPROVER_1_1,
  GUEST_LINK_NOTICE_CUSTOMER_1_1,
  GUEST_LINK_CONSENT_APPROVER_1_0,
  GUEST_LINK_CONSENT_CUSTOMER_1_0,
} from "@/shared/legal/documents/notices";
import { PRIVACY_BODY_1_0 } from "@/shared/legal/documents/previous/privacy-1-0";
import { PRIVACY_BODY_1_1 } from "@/shared/legal/documents/previous/privacy-1-1";
import { PRIVACY_BODY_1_1_1 } from "@/shared/legal/documents/previous/privacy-1-1-1";
import { SUBSCRIPTION_TERMS_BODY_1_0 } from "@/shared/legal/documents/previous/subscription-terms-1-0";
import { TERMS_BODY_1_0 } from "@/shared/legal/documents/previous/terms-1-0";
import { PRIVACY_BODY } from "@/shared/legal/documents/privacy";
import { PRIVACY_BODY_1_2_1 } from "@/shared/legal/documents/privacy-1-2-1";
import { SUBSCRIPTION_TERMS_BODY } from "@/shared/legal/documents/subscription-terms";
import { TERMS_BODY } from "@/shared/legal/documents/terms";
import { REFUND_BODY } from "@/shared/legal/documents/refund";
import { REFUND_BODY_1_0 } from "@/shared/legal/documents/previous/refund-1-0";
import { GET } from "./route";

/** 서버 약관 카탈로그(V15, V30, V31, V32 적용 뒤)의 모든 행과 등록 해시다. */
const CATALOG = [
  ["TOS", "1.0", "b27e6077e58d65b494752f3be0ae2d92b302c27624307bd28f52230dc2a44cbc"],
  ["TOS", "1.1", "2a9fae7a75eef01efdce8b33cc7a195fa74c92bc762c683472152ff480c5ef94"],
  ["PRIVACY", "1.0", "790dadc73d1e0b46fc4ceaa2b2d5c6d2e7ec5c4d4f920b270ddb0dcca35ecc77"],
  ["PRIVACY", "1.1", "371004f23c65f23e841feb1e20ca89251ad32b226e2bae7decf12aa2e6461cd4"],
  ["PRIVACY", "1.1.1", "3422afb570e7775a61ef15977d444163e5c8ced1da773519f5e292dc4063c162"],
  ["PRIVACY", "1.1.2", "d487034ab5325a256672c7f1f54c47eae20c3b59f47f904e25d1940bc283535b"],
  ["PRIVACY", "1.2.1", "65825cb1441c3d7ace8b24316f40956ef187696da14b5f2196d2ae1b71e4ba6b"],
  ["REFUND_POLICY", "1.0", "ca3b07b5745e93e265a254da95daec416da3bf170e3822e90b092603e2c970cc"],
  ["REFUND_POLICY", "1.1", "76a55240d3c5d86a86793b43d3c8a99e6b464ddbe0cfa4592cd0a514412a83f3"],
  ["MARKETING", "1.0", "d0822e7880f278f5cf0b65f0f0ea63cd4530390c93813deedf780fa49d315dff"],
  ["CARD_REGISTRATION", "1.0", "f97894164c79aeb5ddb398f57096a7ddc5bd214e9194e4999dadf4e53d105540"],
  [
    "SUBSCRIPTION_PURCHASE",
    "1.0",
    "31bae3beb921f30d18c5d62f53c54fd700c7e62964d56e5d46fdbd3de79198e5",
  ],
  [
    "SUBSCRIPTION_PURCHASE",
    "1.1",
    "011d39a2d4c8a1cf4ca253d0299a0a07ca00f9e72d8820404f3baedd118b7d86",
  ],
  [
    "GUEST_LINK_NOTICE_APPROVER",
    "1.0",
    "16a89ceb373e5fcb74bdc260573733196918f138793756b384ceb2a9b84e90b6",
  ],
  [
    "GUEST_LINK_NOTICE_CUSTOMER",
    "1.0",
    "fb1a6aa110bb820e403d6544b105c4f6c8f5e59ccfaf800c2de2b68c0f595d50",
  ],
  [
    "GUEST_LINK_NOTICE_APPROVER",
    "1.1",
    "10fd213a95e4d61999e791d20f5b1569dfd145ac7f5bbb36bacd2ce3d047d7b5",
  ],
  [
    "GUEST_LINK_NOTICE_CUSTOMER",
    "1.1",
    "1e3f9990f0299cc67d14c4b5e9c3acdc948267caee1eec8ec2655433af01b850",
  ],
  [
    "GUEST_LINK_CONSENT_APPROVER",
    "1.0",
    "70aa3fecc09f3284aecdc51d9a13843d91624a092449f72158b44044ea782f74",
  ],
  [
    "GUEST_LINK_CONSENT_CUSTOMER",
    "1.0",
    "edcee8229218fa31a5ec467e25221fcc3788e0273d04d5d0b30cb0a30336d734",
  ],
] as const;

function get(termsCode: string, version: string) {
  return GET(new Request(`http://localhost/legal/source/${termsCode}/${version}`), {
    params: Promise.resolve({ termsCode, version }),
  });
}

function sha256(bytes: ArrayBuffer) {
  return createHash("sha256").update(Buffer.from(bytes)).digest("hex");
}

const NO_CONTEXT = {
  officeName: null,
  officeContactPhone: null,
  operatorName: null,
  privacyContact: null,
  retentionDays: null,
};

describe("약관 원문 해시 점검용 원문", () => {
  it.each(CATALOG)(
    "%s %s 응답 바이트의 SHA-256은 카탈로그 등록 해시와 같다",
    async (code, version, hash) => {
      const response = await get(code, version);
      expect(response.status).toBe(200);
      expect(sha256(await response.arrayBuffer())).toBe(hash);
    },
  );

  it.each([
    ["TOS", "1.1", TERMS_BODY],
    ["TOS", "1.0", TERMS_BODY_1_0],
    ["PRIVACY", "1.1", PRIVACY_BODY_1_1],
    ["PRIVACY", "1.1.1", PRIVACY_BODY_1_1_1],
    ["PRIVACY", "1.1.2", PRIVACY_BODY],
    ["PRIVACY", "1.2.1", PRIVACY_BODY_1_2_1],
    ["PRIVACY", "1.0", PRIVACY_BODY_1_0],
    ["SUBSCRIPTION_PURCHASE", "1.1", SUBSCRIPTION_TERMS_BODY],
    ["SUBSCRIPTION_PURCHASE", "1.0", SUBSCRIPTION_TERMS_BODY_1_0],
    ["REFUND_POLICY", "1.0", REFUND_BODY_1_0],
    ["REFUND_POLICY", "1.1", REFUND_BODY],
    ["MARKETING", "1.0", MARKETING_BODY],
    ["CARD_REGISTRATION", "1.0", CARD_REGISTRATION_NOTICE_1_0],
    ["GUEST_LINK_NOTICE_APPROVER", "1.0", GUEST_LINK_NOTICE_APPROVER_1_0],
    ["GUEST_LINK_NOTICE_CUSTOMER", "1.0", GUEST_LINK_NOTICE_CUSTOMER_1_0],
    ["GUEST_LINK_NOTICE_APPROVER", "1.1", GUEST_LINK_NOTICE_APPROVER_1_1],
    ["GUEST_LINK_NOTICE_CUSTOMER", "1.1", GUEST_LINK_NOTICE_CUSTOMER_1_1],
    ["GUEST_LINK_CONSENT_APPROVER", "1.0", GUEST_LINK_CONSENT_APPROVER_1_0],
    ["GUEST_LINK_CONSENT_CUSTOMER", "1.0", GUEST_LINK_CONSENT_CUSTOMER_1_0],
  ])("%s %s는 화면 값을 채우지 않은 원문 상수를 그대로 돌려준다", async (code, version, body) => {
    const response = await get(code, version);
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.text()).toBe(body);
  });

  it.each([
    ["TOS", "0.9"],
    ["REFUND", "1.0"],
    ["REFUND_POLICY", "1.2"],
    ["CARD_REGISTRATION", "1.1"],
    ["constructor", "1.0"],
  ])("원문이 없는 %s %s는 404이고 캐시하지 않는다", async (code, version) => {
    const response = await get(code, version);
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("등록된 고지 원문과 화면 문구", () => {
  it("카드 등록 안내 화면의 본문과 확인 문구는 등록된 원문에 있다", () => {
    for (const text of [
      CARD_NOTICE_COPY.body,
      CARD_NOTICE_COPY.checkLabel,
      CARD_NOTICE_COPY.uncheckedError,
      CARD_NOTICE_COPY.changedError,
    ]) {
      expect(CARD_REGISTRATION_NOTICE_1_0).toContain(text);
    }
  });

  it("방문 조율 링크 안내 화면의 고정 문장은 등록된 원문에 있다", () => {
    const approver = approverNoticeLines(NO_CONTEXT);
    for (const line of [approver[1], approver[2], approver[5], APPROVER_VISIBLE_INFO_NOTICE]) {
      expect(GUEST_LINK_NOTICE_APPROVER_1_0).toContain(line);
    }
    const customer = customerNoticeLines(NO_CONTEXT);
    for (const line of [customer[1], customer[2], customer[5]]) {
      expect(GUEST_LINK_NOTICE_CUSTOMER_1_0).toContain(line);
    }
  });
});
