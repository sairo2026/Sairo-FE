import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  displayedEffectiveDate,
  effectiveLegalVersion,
  findCatalogLegalDocument,
  findLegalDocument,
  findPreviousLegalDocument,
} from "./registry";

describe("이용약관과 개인정보처리방침의 사실 정정", () => {
  it("FE 1.1 원문 해시는 BE V32 카탈로그 해시와 일치한다", () => {
    const expected = {
      terms: "2a9fae7a75eef01efdce8b33cc7a195fa74c92bc762c683472152ff480c5ef94",
      "subscription-terms": "011d39a2d4c8a1cf4ca253d0299a0a07ca00f9e72d8820404f3baedd118b7d86",
    } as const;
    for (const [slug, hash] of Object.entries(expected)) {
      const document =
        slug === "terms" ? findPreviousLegalDocument(slug, "1.1") : findLegalDocument(slug);
      expect(document?.version).toBe("1.1");
      if (!document) throw new Error(`${slug} 약관이 없습니다`);
      expect(
        createHash("sha256").update(document.body.replaceAll("\r\n", "\n"), "utf8").digest("hex"),
      ).toBe(hash);
    }
  });
  it("이전 판 처리방침 1.1은 BE 카탈로그 해시와 같은 원문을 한 글자도 고치지 않고 열람하게 둔다", () => {
    const previous = findPreviousLegalDocument("privacy", "1.1");
    if (!previous) throw new Error("처리방침 1.1이 없습니다");
    expect(previous.effectiveDate).toBe("2026년 12월 1일");
    expect(
      createHash("sha256").update(previous.body.replaceAll("\r\n", "\n"), "utf8").digest("hex"),
    ).toBe("371004f23c65f23e841feb1e20ca89251ad32b226e2bae7decf12aa2e6461cd4");
  });
  it("이용약관의 등록 버전과 적용 시각을 구분하고 처리방침 1.1.3을 등록한다", () => {
    const terms = findLegalDocument("terms");
    if (!terms) throw new Error("이용약관이 없습니다");
    expect(terms.version).toBe("1.2");
    const effectiveAt = Date.parse(terms.effectiveAt ?? "");
    expect(effectiveLegalVersion(terms, effectiveAt - 1)).toBe("1.1");
    // 예정 시행을 연기했으므로 예정 시각이 지나도 1.1을 적용한다.
    expect(terms.postponed).toBe(true);
    expect(effectiveLegalVersion(terms, effectiveAt)).toBe("1.1");
    // 연기는 1.2에만 적용하고, 이미 시행한 판과 가입 동의 카탈로그의 1.1은 원래 시행일을 유지한다.
    for (const [version, date] of [
      ["1.1", "2026년 12월 1일"],
      ["1.0", "2026년 11월 10일"],
    ] as const) {
      const previous = findPreviousLegalDocument("terms", version);
      expect(previous?.postponed).toBeFalsy();
      expect(previous?.postponementNotice).toBeUndefined();
      expect(previous && displayedEffectiveDate(previous)).toBe(date);
    }
    const catalog = findCatalogLegalDocument("TOS", "1.1");
    expect(catalog && displayedEffectiveDate(catalog)).toBe("2026년 12월 1일");
    expect(findLegalDocument("privacy")?.version).toBe("1.2");
    expect(findPreviousLegalDocument("privacy", "1.1.3")?.effectiveDate).toBe("2026년 12월 13일");
  });
  it("정정본 1.1.1 원문 해시를 고정한다(BE 약관 카탈로그 등록 값과 맞춰야 한다)", () => {
    const previous = findPreviousLegalDocument("privacy", "1.1.1");
    if (!previous) throw new Error("처리방침 1.1.1이 없습니다");
    expect(
      createHash("sha256").update(previous.body.replaceAll("\r\n", "\n"), "utf8").digest("hex"),
    ).toBe("3422afb570e7775a61ef15977d444163e5c8ced1da773519f5e292dc4063c162");
  });
  it("정정본 1.1.2 원문 해시를 고정한다(BE 약관 카탈로그 등록 값과 맞춰야 한다)", () => {
    const current = findPreviousLegalDocument("privacy", "1.1.2");
    if (!current) throw new Error("처리방침이 없습니다");
    expect(
      createHash("sha256").update(current.body.replaceAll("\r\n", "\n"), "utf8").digest("hex"),
    ).toBe("d487034ab5325a256672c7f1f54c47eae20c3b59f47f904e25d1940bc283535b");
  });
  it("정정본 1.1.1은 1.1에서 제7조 행, 제8조 제1항과 제3항, 개정 이력만 바꾼다", () => {
    const current = findPreviousLegalDocument("privacy", "1.1.1");
    const previous = findPreviousLegalDocument("privacy", "1.1");
    if (!current || !previous) throw new Error("처리방침이 없습니다");
    expect(current.effectiveDate).toBe("2026년 12월 12일");
    expect(current.body).toContain("Plus Five Five, Inc.(서비스명 Resend, 하위 수탁자 포함)");
    expect(current.body).toContain("서울 리전의 서비스로 전환하는 중이며");
    expect(current.body).toContain("발송 뒤 최대 30일(공급자 안내에 따름)");
    expect(current.body).not.toContain("확인 중");
    expect(current.body).toContain(
      "이 방침에 적힌 경우를 제외하고 이용자의 개인정보를 별도로 국외 서버에 저장하지 않습니다.",
    );
    expect(current.body).toContain("개인정보 보호법 제28조의8");
    expect(current.body).toContain(
      "정정본 1.1.1: 이메일 발송 업체와 국외 이전 기재가 실제 처리와 맞지 않아 바로잡았습니다.",
    );
    expect(previous.body).not.toContain("Plus Five Five");
    // 제7조의 다른 행(AWS 등)은 1.1과 같다.
    const rows = (body: string) =>
      body.split("\n").filter((line) => line.startsWith("| Amazon Web Services"));
    expect(rows(current.body)).toEqual(rows(previous.body));
  });

  it("정정본 1.1.2는 1.1.1에서 제7조 AWS·Resend 행, 제8조 제3항, 개정 이력만 바꾼다", () => {
    const current = findPreviousLegalDocument("privacy", "1.1.2");
    const previous = findPreviousLegalDocument("privacy", "1.1.1");
    if (!current || !previous) throw new Error("처리방침이 없습니다");
    const before = previous.body.replaceAll("\r\n", "\n").split("\n");
    const after = current.body.replaceAll("\r\n", "\n").split("\n");
    const beforeSet = new Set(before);
    const afterSet = new Set(after);
    // 빈 줄은 양쪽에 있으므로 새로 생기거나 사라진 줄만 비교한다.
    const added = after.filter((line) => !beforeSet.has(line));
    const removed = before.filter((line) => !afterSet.has(line));
    expect(added).toHaveLength(4);
    expect(removed).toHaveLength(3);
    expect(added.join("\n")).toContain(
      "| Amazon Web Services | 서버, 데이터베이스, 파일 저장, 모니터링, 이메일 발송(Amazon SES 포함) |",
    );
    expect(added.join("\n")).toContain(
      "2026년 12월 12일 오후 3시 13분(한국 시간) 이전에 보낸 이메일의 발송 기록 보관",
    );
    expect(added.join("\n")).toContain("Amazon Web Services Korea LLC의 Amazon SES");
    expect(added.join("\n")).toContain(
      "이 업체에 남은 기록이 삭제된 것을 확인한 뒤 이 항을 삭제하는 개정을 하겠습니다.",
    );
    expect(added.join("\n")).toContain(
      "{시행일} 정정본 1.1.2: 이메일 발송 업체를 서울 리전의 서비스로 바꾼 사실에 맞춰 바로잡았습니다.",
    );
    expect(current.body).not.toContain("전환하는 중");
    expect(current.body).not.toMatch(/법률 검토 완료|국외 이전 없음|완전 국내 처리/);
  });

  it("이용약관은 문자 인증을 가입 조건으로 단정하지 않는다", () => {
    const terms = findLegalDocument("terms");
    if (!terms) throw new Error("이용약관이 없습니다");
    expect(terms.body).not.toContain("휴대폰 번호 인증을 마쳐야 합니다");
    expect(terms.body).toContain(
      "문자 인증을 제공하지 않는 동안에는 입력한 번호를 인증 없이 저장하며",
    );
  });

  it("개인정보처리방침은 암호화하지 않는 항목을 암호화한다고 적지 않는다", () => {
    const privacy = findLegalDocument("privacy");
    if (!privacy) throw new Error("개인정보처리방침이 없습니다");
    expect(privacy.body).not.toContain("카카오 식별자와 연락처의 암호화 저장");
    expect(privacy.body).toContain("데이터베이스와 파일 저장소의 저장 시 암호화");
    expect(privacy.body).toContain("승인자 연락처와 비회원 권리 요청 연락처");
  });

  it("회원 탈퇴 조건은 유일한 대표가 아니라 대표 권한을 가진 회원 전체에 적용한다", () => {
    const terms = findLegalDocument("terms");
    if (!terms) throw new Error("이용약관이 없습니다");
    expect(terms.body).not.toContain("유일한 대표");
    expect(terms.body).toContain(
      "사무소의 대표 권한을 가진 회원은 모두 다른 구성원에게 대표를 이전하거나 사무소를 종료해 대표가 아니게 된 뒤에 탈퇴할 수 있습니다",
    );
  });

  it("약관 변경 안내는 실제 알림 방식인 서비스 안 알림과 이메일로 적는다", () => {
    const terms = findLegalDocument("terms");
    if (!terms) throw new Error("이용약관이 없습니다");
    expect(terms.body).not.toContain("대표 계정 이메일로 알립니다");
    expect(terms.body).toContain(
      "서비스 안 알림으로 알리며 이메일 주소가 있는 경우 같은 내용을 이메일로도 알립니다",
    );
  });

  it("개인정보 보관 기간 표는 삭제 작업이 없는 알림 90일 보관을 적지 않는다", () => {
    const privacy = findLegalDocument("privacy");
    if (!privacy) throw new Error("개인정보처리방침이 없습니다");
    expect(privacy.body).not.toContain("| 알림 | 90일 |");
    expect(privacy.body).toContain(
      "| 알림 | 사무소의 반환 기간이 끝나 일반 업무 데이터를 파기할 때 함께 삭제 |",
    );
  });

  it("이전 시행 버전 본문은 서버 카탈로그의 시행일과 함께 직전 버전을 보여준다", () => {
    for (const slug of ["terms", "privacy", "subscription-terms", "refund-policy"] as const) {
      const current = findLegalDocument(slug);
      const previous = findPreviousLegalDocument(slug, "1.0");
      expect(current?.effectiveDate).toBeTruthy();
      expect(previous?.version).toBe("1.0");
      expect(previous?.effectiveDate).toBe("2026년 11월 10일");
      expect(previous?.body).not.toBe(current?.body);
    }
    expect(findPreviousLegalDocument("terms", "0.9")).toBeUndefined();
    expect(findPreviousLegalDocument("marketing", "1.0")).toBeUndefined();
  });

  it("개인정보처리방침의 인증 시각 안내는 문자 인증 제공 여부에 따른다", () => {
    const privacy = findLegalDocument("privacy");
    if (!privacy) throw new Error("개인정보처리방침이 없습니다");
    expect(privacy.body).toContain("인증 시각은 문자 인증을 제공하는 동안에만 기록");
  });
});
