import workbook from "./workbook.json";

const extraProperty = [
  ["매물건물명", "propertyBuildingName"],
  ["거래유형", "propertyDealType"],
  ["매매가(원)", "propertySalePrice"],
  ["보증금(원)", "propertyDepositAmount"],
  ["월세(원)", "propertyMonthlyRentAmount"],
  ["담당자", "propertyManagerName"],
] as const;
const contract = [
  ["계약번호", "contractSourceId"],
  ["매물번호", "contractPropertySourceId"],
  ["거래유형", "contractDealType"],
  ["체결일", "contractSignedDate"],
  ["매매가(원)", "contractSalePrice"],
  ["보증금(원)", "contractDepositAmount"],
  ["월세(원)", "contractMonthlyRentAmount"],
  ["잔금일", "contractBalanceDueDate"],
  ["임대시작일", "contractLeaseStartDate"],
  ["임대만기일", "contractLeaseEndDate"],
  ["종료여부", "contractEnded"],
  ["실제종료일", "contractEndedDate"],
  ["매도인임대인", "contractSellerName"],
  ["임대인연락처", "contractSellerPhone"],
  ["임대인고객번호", "contractSellerSourceId"],
  ["매수인임차인", "contractBuyerName"],
  ["임차인연락처", "contractBuyerPhone"],
  ["임차인고객번호", "contractBuyerSourceId"],
  ["계약메모", "contractMemo"],
] as const;

export const recoveryPropertyHeaders = [
  ...workbook.매물,
  ...extraProperty.map(([header]) => header),
];
export function recoveryLayout(names: string[], type: string, propertyFields: readonly string[]) {
  if (type !== "CONTRACT" && type !== "PROPERTY") return null;
  const basic: (readonly [string, string])[] = [];
  if (type === "PROPERTY") {
    for (const [index, header] of workbook.매물.entries()) {
      const field = propertyFields[index];
      if (!field) return null;
      basic.push([header, field]);
    }
  }
  const expected = type === "CONTRACT" ? contract : [...basic, ...extraProperty];
  if (names.length !== expected.length || new Set(names).size !== expected.length) return null;
  const pairs = expected.map(
    ([name, target], index) =>
      [index === 0 && names.includes("회수V2" + name) ? "회수V2" + name : name, target] as const,
  );
  return pairs.every(([name]) => names.includes(name)) ? pairs : null;
}
