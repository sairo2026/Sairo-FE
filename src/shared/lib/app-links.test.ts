import { describe, expect, it } from "vitest";
import { androidAssetLinks, appLinkResponse, appleAppSiteAssociation } from "./app-links";

const PRINT = Array.from({ length: 32 }, () => "ab").join(":");

describe("앱 연결 파일", () => {
  it("서명 지문이 없거나 하나라도 틀리면 내보내지 않는다", () => {
    expect(androidAssetLinks({})).toBeNull();
    expect(androidAssetLinks({ SAIRO_ANDROID_CERT_SHA256: "AB:CD" })).toBeNull();
    expect(androidAssetLinks({ SAIRO_ANDROID_CERT_SHA256: `${PRINT},틀린값` })).toBeNull();
  });

  it("지문을 대문자로 맞춰 사이로 앱에만 연결한다", () => {
    const [link] = androidAssetLinks({ SAIRO_ANDROID_CERT_SHA256: ` ${PRINT} ` }) ?? [];
    expect(link?.target).toEqual({
      namespace: "android_app",
      package_name: "agency.sairo.sairo_mobile",
      sha256_cert_fingerprints: [PRINT.toUpperCase()],
    });
  });

  it("고객과 승인자가 받는 링크는 앱으로 열지 않는다", () => {
    expect(appleAppSiteAssociation({})).toBeNull();
    expect(appleAppSiteAssociation({ SAIRO_APPLE_TEAM_ID: "short" })).toBeNull();
    const [detail] =
      appleAppSiteAssociation({ SAIRO_APPLE_TEAM_ID: "ABCDE12345" })?.applinks.details ?? [];
    expect(detail?.appIDs).toEqual(["ABCDE12345.agency.sairo.sairoMobile"]);
    const paths = detail?.components.map((item) => item["/"]) ?? [];
    expect(paths).toContain("/coordinations*");
    expect(paths.some((path) => /^\/(visit|approver|ops)/.test(path))).toBe(false);
  });

  it("값이 없으면 404, 있으면 JSON으로 답한다", async () => {
    expect(appLinkResponse(null).status).toBe(404);
    const response = appLinkResponse([]);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("application/json");
  });
});
