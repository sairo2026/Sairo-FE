import { describe, expect, it } from "vitest";
import {
  emptyContractForm,
  newParty,
  parseAmount,
  toCorrectionRequest,
  toCreateRequest,
  toDraftCreateRequest,
  toDraftUpdateRequest,
  toSeoulDateTime,
  validateContractForm,
  validateReason,
} from "./form";
import { partyText } from "./labels";

function leaseForm() {
  return {
    ...emptyContractForm("2"),
    dealType: "MONTHLY",
    signedDate: "2026-11-01",
    sellerParties: [newParty({ name: " 박임대 ", phone: "1".repeat(15) }), newParty()],
    buyerParties: [newParty({ name: "최임차", customerId: "7" })],
    depositAmount: "1,000,000",
    monthlyRentAmount: "500000",
    leaseStartDate: "2026-12-01",
    leaseEndDate: "2028-11-30",
    balanceDueDate: "",
    balanceDueDatePendingReason: "협의 중",
  };
}

describe("계약 입력 모델", () => {
  it("금액은 쉼표를 빼고 양의 정수만 받는다", () => {
    expect(parseAmount("1,234")).toBe(1234);
    expect(parseAmount("12.5")).toBeNaN();
    expect(parseAmount("")).toBeNaN();
  });

  it("체결일이 오늘보다 늦으면 초안과 체결 모두 거절한다", () => {
    const future = { ...leaseForm(), signedDate: "2999-01-01" };
    expect(validateContractForm(future, "draft").signedDate).toBe(
      "체결일은 오늘보다 늦을 수 없습니다.",
    );
    expect(validateContractForm(future, "sign").signedDate).toBe(
      "체결일은 오늘보다 늦을 수 없습니다.",
    );
  });

  it("체결 검증은 거래유형별 필수값과 잔금 사유를 확인한다", () => {
    const errors = validateContractForm(
      { ...leaseForm(), depositAmount: "", leaseEndDate: "", balanceDueDatePendingReason: "" },
      "sign",
    );
    expect(errors.depositAmount).toBeDefined();
    expect(errors.leaseEndDate).toBeDefined();
    expect(errors.balanceDueDate).toBeDefined();
    expect(validateContractForm(leaseForm(), "sign")).toEqual({});
  });

  it("초안 검증은 거래유형과 담당자만 요구한다", () => {
    const errors = validateContractForm(emptyContractForm(), "draft");
    expect(Object.keys(errors).sort()).toEqual(["dealType", "managingMembershipId"]);
  });

  it("이름이 빈 당사자는 요청에서 빼고 이름은 앞뒤 공백을 지운다", () => {
    const request = toCreateRequest(leaseForm());
    expect(request.sellerLandlordParties).toEqual([
      { name: "박임대", phone: "1".repeat(15), customerId: null },
    ]);
    expect(request.buyerTenantParties[0]?.customerId).toBe(7);
    expect(request.depositAmount).toBe(1000000);
    expect(request.balanceDueDate).toBeNull();
    expect(request.balanceDueDatePendingReason).toBe("협의 중");
  });

  it("새 연락처는 초안과 체결에서 검증하고 기존 연락처는 보존한다", () => {
    const form = leaseForm();
    form.sellerParties = [newParty({ name: "당사자", phone: "기존 값" })];
    const original = { sellerLandlordParties: [{ phone: "기존 값" }], buyerTenantParties: [] };
    expect(validateContractForm(form, "draft").sellerLandlordParties).toBeDefined();
    expect(validateContractForm(form, "sign").sellerLandlordParties).toBeDefined();
    expect(validateContractForm(form, "draft", { original }).sellerLandlordParties).toBeUndefined();
  });

  it("매매는 보증금과 임대기간을 보내지 않는다", () => {
    const request = toDraftCreateRequest({
      ...leaseForm(),
      dealType: "SALE",
      salePrice: "900000000",
    });
    expect(request.salePrice).toBe(900000000);
    expect(request.depositAmount).toBeNull();
    expect(request.leaseStartDate).toBeNull();
    expect(request.monthlyRentAmount).toBeNull();
  });

  it("정정 요청은 전체값과 기존 당사자 번호를 담고 새 당사자는 번호가 null이다", () => {
    const form = leaseForm();
    form.sellerParties = [
      newParty({ partyId: 11, name: "박임대" }),
      newParty({ name: "새당사자" }),
    ];
    const request = toCorrectionRequest(form, 5, " 사유 ", "2026-11-02T10:00:00+09:00");
    expect(request.baseRevisionId).toBe(5);
    expect(request.reason).toBe("사유");
    expect(request.sellerLandlordParties.map((party) => [party.partyId, party.sequenceNo])).toEqual(
      [
        [11, 1],
        [null, 2],
      ],
    );
  });

  it("초안 수정은 기존 당사자 번호를 보내고 새 당사자와 신규 계약에는 번호를 보내지 않는다", () => {
    const form = leaseForm();
    form.sellerParties = [
      newParty({ partyId: 11, name: " 정정한 임대인 " }),
      newParty({ name: "새 임대인" }),
    ];
    form.buyerParties = [newParty({ partyId: 22, name: "임차인" })];

    const update = toDraftUpdateRequest(form);
    expect(update.sellerLandlordParties?.[0]).toMatchObject({
      partyId: 11,
      name: "정정한 임대인",
    });
    expect(update.sellerLandlordParties?.[1]).not.toHaveProperty("partyId");
    expect(update.buyerTenantParties?.[0]).toHaveProperty("partyId", 22);
    const createdParty = toDraftCreateRequest(form).sellerLandlordParties?.[0];
    expect(createdParty).toMatchObject({ name: "정정한 임대인" });
    expect(createdParty).not.toHaveProperty("partyId");
  });

  it("사유는 비어 있거나 2000자를 넘으면 오류다", () => {
    expect(validateReason("  ")).toBeDefined();
    expect(validateReason("가".repeat(2001))).toBeDefined();
    expect(validateReason("가".repeat(2000))).toBeUndefined();
  });

  it("효력시각은 한국 시간대로 만들고 비어 있으면 null이다", () => {
    expect(toSeoulDateTime("2026-11-09", "10:00")).toBe("2026-11-09T10:00:00+09:00");
    expect(toSeoulDateTime("2026-11-09", "")).toBeNull();
  });

  it("당사자 표시는 둘 이상이면 외 N명을 붙인다", () => {
    expect(partyText("박임대", 1)).toBe("박임대");
    expect(partyText("박임대", 3)).toBe("박임대 외 2명");
    expect(partyText(null, 0)).toBe("-");
  });
});

describe("서류 업로드 폼", () => {
  it("계약 버전과 확인 값을 멀티파트 필드로 담고 비어 있는 날짜는 보내지 않는다", async () => {
    const { toDocumentForm } = await import("./document");
    const file = new File(["x"], "계약서.pdf", { type: "application/pdf" });
    const form = toDocumentForm(
      {
        documentType: "SALES_CONTRACT",
        writtenDate: "2026-10-01",
        deliveredDate: "",
        datePendingReason: " 교부일 확인 중 ",
        piiReviewed: true,
        piiMaskingConfirmed: false,
      },
      file,
      77,
      true,
    );
    expect(form.get("contractRevisionId")).toBe("77");
    expect(form.get("documentType")).toBe("SALES_CONTRACT");
    expect(form.get("writtenDate")).toBe("2026-10-01");
    expect(form.has("deliveredDate")).toBe(false);
    expect(form.get("datePendingReason")).toBe("교부일 확인 중");
    expect(form.get("piiReviewed")).toBe("true");
    expect(form.get("piiMaskingConfirmed")).toBe("false");
    expect((form.get("file") as File).name).toBe("계약서.pdf");
  });

  it("작성일과 교부일이 모두 있으면 미기재 사유를 보내지 않는다", async () => {
    const { toDocumentForm } = await import("./document");
    const file = new File(["x"], "계약서.pdf", { type: "application/pdf" });
    const form = toDocumentForm(
      {
        documentType: "SALES_CONTRACT",
        writtenDate: "2026-10-01",
        deliveredDate: "2026-10-02",
        datePendingReason: "이전에 적은 사유",
        piiReviewed: true,
        piiMaskingConfirmed: false,
      },
      file,
      77,
      true,
    );
    expect(form.has("datePendingReason")).toBe(false);
  });
});
