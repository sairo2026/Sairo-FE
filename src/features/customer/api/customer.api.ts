import {
  CandidatePropertyFilterResponseSchema,
  CustomerConsultationCreateResponseSchema,
  CustomerConsultationListResponseSchema,
  CustomerConsultationRevisionListResponseSchema,
  CustomerConsultationUpdateResponseSchema,
  CustomerCreateResponseSchema,
  CustomerListResponseSchema,
  CustomerMergeResponseSchema,
  CustomerRestoreResponseSchema,
  DemandConditionCreateResponseSchema,
  DemandConditionUpdateResponseSchema,
  DuplicateCustomerCheckResponseSchema,
  OwnerOccupantCreateResponseSchema,
  OwnerOccupantUpdateResponseSchema,
  PropertyInterestCreateResponseSchema,
  PropertyInterestUpdateResponseSchema,
} from "@/lib/api/contracts/customer.schema";
import type {
  CustomerConsultationCreateRequest,
  CustomerConsultationUpdateRequest,
  CustomerCreateRequest,
  CustomerMergeRequest,
  CustomerUpdateRequest,
  DemandConditionCreateRequest,
  DemandConditionUpdateRequest,
  OwnerOccupantCreateRequest,
  OwnerOccupantUpdateRequest,
  PropertyInterestCreateRequest,
  PropertyInterestUpdateRequest,
} from "@/lib/api/contracts/customer.schema";
import { PropertyCategoryListResponseSchema } from "@/lib/api/contracts/property.schema";
import { listPropertySlice } from "@/features/property/api/property.api";
import { apiFetch, withQuery } from "@/shared/api/client";
import { buildSliceBody } from "@/shared/api/slice";
import {
  CustomerCountWireSchema,
  CustomerDetailWireSchema,
  CustomerSliceWireSchema,
  CustomerUpdateWireSchema,
} from "./wire";

export type CustomerListParams = {
  role?: string;
  keyword?: string;
  archived?: boolean;
  sort?: string;
  page: number;
  size: number;
  /** 이전 응답의 nextCursor·prevCursor. 있으면 page 대신 이어서 이동한다(slice 전용). */
  cursor?: string;
  /** "LAST"면 정렬의 끝에서 size건을 받는다(slice 전용). */
  edge?: "LAST";
};

export type CustomerCountParams = Pick<CustomerListParams, "role" | "keyword" | "archived">;

function ifMatch(version: number) {
  return { "If-Match": String(version) };
}

export function listCustomers(
  params: Omit<CustomerListParams, "cursor" | "edge">,
  signal?: AbortSignal,
) {
  if (params.keyword) {
    const { page, size, ...criteria } = params;
    return apiFetch("/api/customers/search", {
      method: "POST",
      body: { criteria, page, size },
      cache: "no-store",
      retry: false,
      schema: CustomerListResponseSchema,
      signal,
    });
  }
  return apiFetch(withQuery("/api/customers", { ...params }), {
    schema: CustomerListResponseSchema,
    signal,
  });
}

export function listCustomerSlice(
  { page, size, cursor, edge, ...criteria }: CustomerListParams,
  signal?: AbortSignal,
  /** 접근 상태 확인보다 먼저 보내는 미리 읽기는 세션 만료·재동의·재인증 전역 처리를 건드리지 않는다. */
  options: { skipAuthEvents?: boolean; skipStepUp?: boolean } = {},
) {
  return apiFetch("/api/customers/slice", {
    method: "POST",
    body: buildSliceBody(criteria, size, { page, cursor, edge }),
    cache: "no-store",
    schema: CustomerSliceWireSchema,
    signal,
    ...options,
  });
}

export function countCustomers(params: CustomerCountParams, signal?: AbortSignal, limit?: number) {
  return apiFetch("/api/customers/count", {
    method: "POST",
    body: limit === undefined ? { criteria: params } : { criteria: params, limit },
    cache: "no-store",
    schema: CustomerCountWireSchema,
    signal,
  });
}

export function findDuplicateCustomers(name: string, phone: string, signal?: AbortSignal) {
  return apiFetch("/api/customers/duplicate-candidates", {
    method: "POST",
    body: { name, phone },
    schema: DuplicateCustomerCheckResponseSchema,
    cache: "no-store",
    retry: false,
    signal,
  });
}

export function createCustomer(
  request: CustomerCreateRequest,
  idempotencyKey?: string,
  signal?: AbortSignal,
) {
  return apiFetch("/api/customers", {
    method: "POST",
    body: request,
    idempotencyKey,
    signal,
    schema: CustomerCreateResponseSchema,
  });
}

export function fetchCustomer(customerId: number) {
  return apiFetch(`/api/customers/${customerId}`, { schema: CustomerDetailWireSchema });
}

export function updateCustomer(
  customerId: number,
  request: CustomerUpdateRequest,
  version: number,
  signal?: AbortSignal,
) {
  return apiFetch(`/api/customers/${customerId}`, {
    method: "PATCH",
    body: request,
    headers: ifMatch(version),
    signal,
    schema: CustomerUpdateWireSchema,
  });
}

export function deleteCustomer(customerId: number) {
  return apiFetch(`/api/customers/${customerId}`, { method: "DELETE" });
}

export function restoreCustomer(customerId: number) {
  return apiFetch(`/api/customers/${customerId}/restore`, {
    method: "POST",
    schema: CustomerRestoreResponseSchema,
  });
}

export function mergeCustomers(request: CustomerMergeRequest, primaryVersion: number) {
  return apiFetch("/api/customers/merge", {
    method: "POST",
    body: request,
    headers: ifMatch(primaryVersion),
    schema: CustomerMergeResponseSchema,
  });
}

export function listConsultations(customerId: number) {
  return apiFetch(`/api/customers/${customerId}/consultations`, {
    schema: CustomerConsultationListResponseSchema,
  });
}

export function createConsultation(customerId: number, request: CustomerConsultationCreateRequest) {
  return apiFetch(`/api/customers/${customerId}/consultations`, {
    method: "POST",
    body: request,
    schema: CustomerConsultationCreateResponseSchema,
  });
}

export function updateConsultation(
  consultationId: number,
  request: CustomerConsultationUpdateRequest,
  version: number,
) {
  return apiFetch(`/api/customer-consultations/${consultationId}`, {
    method: "PATCH",
    body: request,
    headers: ifMatch(version),
    schema: CustomerConsultationUpdateResponseSchema,
  });
}

export function listConsultationRevisions(consultationId: number) {
  return apiFetch(`/api/customer-consultations/${consultationId}/revisions`, {
    schema: CustomerConsultationRevisionListResponseSchema,
  });
}

export function createPropertyInterest(customerId: number, request: PropertyInterestCreateRequest) {
  return apiFetch(`/api/customers/${customerId}/property-interests`, {
    method: "POST",
    body: request,
    schema: PropertyInterestCreateResponseSchema,
  });
}

export function updatePropertyInterest(
  interestId: number,
  request: PropertyInterestUpdateRequest,
  customerVersion: number,
) {
  return apiFetch(`/api/customer-property-interests/${interestId}`, {
    method: "PATCH",
    body: request,
    headers: ifMatch(customerVersion),
    schema: PropertyInterestUpdateResponseSchema,
  });
}

export function createOwnerOccupant(propertyId: number, request: OwnerOccupantCreateRequest) {
  return apiFetch(`/api/properties/${propertyId}/owner-occupants`, {
    method: "POST",
    body: request,
    schema: OwnerOccupantCreateResponseSchema,
  });
}

export function updateOwnerOccupant(
  linkId: number,
  request: OwnerOccupantUpdateRequest,
  customerVersion: number,
) {
  return apiFetch(`/api/owner-occupants/${linkId}`, {
    method: "PATCH",
    body: request,
    headers: ifMatch(customerVersion),
    schema: OwnerOccupantUpdateResponseSchema,
  });
}

export function createDemandCondition(customerId: number, request: DemandConditionCreateRequest) {
  return apiFetch(`/api/customers/${customerId}/demand-conditions`, {
    method: "POST",
    body: request,
    schema: DemandConditionCreateResponseSchema,
  });
}

export function updateDemandCondition(
  conditionId: number,
  request: DemandConditionUpdateRequest,
  version: number,
) {
  return apiFetch(`/api/demand-conditions/${conditionId}`, {
    method: "PATCH",
    body: request,
    headers: ifMatch(version),
    schema: DemandConditionUpdateResponseSchema,
  });
}

export function fetchCandidateProperties(conditionId: number) {
  return apiFetch(`/api/demand-conditions/${conditionId}/candidate-properties`, {
    schema: CandidatePropertyFilterResponseSchema,
  });
}

export function searchPropertiesByKeyword(keyword: string, signal?: AbortSignal) {
  return listPropertySlice({ keyword, page: 0, size: 25 }, signal);
}

export function listPropertyCategories() {
  return apiFetch("/api/property-categories", { schema: PropertyCategoryListResponseSchema });
}
