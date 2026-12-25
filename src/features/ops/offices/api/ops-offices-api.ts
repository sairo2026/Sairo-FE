import {
  OpsAuditLogResponseSchema,
  OpsImportSupportRequestListResponseSchema,
  OpsSupportInquiryListResponseSchema,
  OperatorOfficeListResponseSchema,
} from "@/lib/api/contracts/ops.schema";
import { apiFetch } from "@/shared/api/client";
import { opsKeys, opsPath } from "../../api/ops-api";
import { OpsInvoiceListWireSchema } from "../../billing/invoice-wire";
import { OfficeDetailWireSchema } from "./wire";
import type { OpsListParams } from "../../api/ops-api";

export type OfficeListFilter = {
  keyword: string;
  registrationStatus: string;
  subscriptionStatus: string;
};

export const opsOfficeKeys = {
  list: (filter: OfficeListFilter, page: number, size: number) =>
    opsKeys.scope("offices", "list", filter, page, size),
  detail: (officeId: number) => opsKeys.scope("offices", "detail", officeId),
  tab: (officeId: number, tab: string, page: number, size: number) =>
    opsKeys.scope("offices", "tab", officeId, tab, page, size),
};

/**
 * 사업자등록번호는 숫자 10자리로 저장되므로 "123-45-67890" 모양으로 입력하면 하이픈을 뺀다.
 * 개설등록번호("11110-2026-00001")도 하이픈 모양으로 저장되어 있어, 사업자번호 모양과 정확히
 * 맞을 때만 바꾸고 그 밖의 입력(이름 속 숫자, 개설등록번호 등)은 앞뒤 공백만 정리해 그대로 보낸다.
 */
export function normalizeOfficeKeyword(raw: string): string {
  const keyword = raw.trim();
  return /^\d{3}-\d{2}-\d{5}$/.test(keyword) ? keyword.replaceAll("-", "") : keyword;
}

export function fetchOfficeList(filter: OfficeListFilter, page: number, size: number) {
  return apiFetch(
    opsPath("/api/ops/offices", {
      keyword: normalizeOfficeKeyword(filter.keyword),
      registrationStatus: filter.registrationStatus,
      subscriptionStatus: filter.subscriptionStatus,
      page,
      size,
    }),
    { schema: OperatorOfficeListResponseSchema },
  );
}

export function fetchOfficeDetail(officeId: number) {
  return apiFetch(`/api/ops/offices/${officeId}`, { schema: OfficeDetailWireSchema });
}

function tabParams(officeId: number, page: number, size: number): OpsListParams {
  return { officeId, page, size };
}

export function fetchOfficeInvoices(officeId: number, page: number, size: number) {
  return apiFetch(opsPath("/api/ops/billing/invoices", tabParams(officeId, page, size)), {
    schema: OpsInvoiceListWireSchema,
  });
}

export function fetchOfficeInquiries(officeId: number, page: number, size: number) {
  return apiFetch(opsPath("/api/ops/support-inquiries", tabParams(officeId, page, size)), {
    schema: OpsSupportInquiryListResponseSchema,
  });
}

export function fetchOfficeImportRequests(officeId: number, page: number, size: number) {
  return apiFetch(opsPath("/api/ops/import-support-requests", tabParams(officeId, page, size)), {
    schema: OpsImportSupportRequestListResponseSchema,
  });
}

export function fetchOfficeAuditLog(officeId: number, page: number, size: number) {
  return apiFetch(
    opsPath("/api/ops/audit-log", {
      targetType: "OFFICE",
      targetId: officeId,
      page,
      size,
    }),
    { schema: OpsAuditLogResponseSchema },
  );
}
