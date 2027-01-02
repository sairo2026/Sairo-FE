import {
  CandidatePropertyFilterResponseSchema,
  CustomerConsultationCreateResponseSchema,
  CustomerConsultationUpdateResponseSchema,
  CustomerCreateResponseSchema,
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
import { apiFetch, withQuery } from "@/shared/api/client";
import { buildSliceBody } from "@/shared/api/slice";
import type { ExpectedEffect } from "@/shared/deletion-effect/deletion-effect";
import type { toCustomerCriteria } from "../model/customer-filter";
import {
  ConsultationListWireSchema,
  ConsultationRevisionListWireSchema,
  CustomerCountWireSchema,
  CustomerDetailWireSchema,
  CustomerFilterWireSchema,
  CustomerListWireSchema,
  CustomerSliceWireSchema,
  CustomerUpdateWireSchema,
} from "./wire";
import type { ConsultationCreateBody, ConsultationUpdateBody } from "./wire";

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
      schema: CustomerListWireSchema,
      signal,
    });
  }
  return apiFetch(withQuery("/api/customers", { ...params }), {
    schema: CustomerListWireSchema,
    signal,
  });
}

export function listCustomerSlice(
  { page, size, cursor, edge, ...criteria }: CustomerListParams,
  signal?: AbortSignal,
) {
  return apiFetch("/api/customers/slice", {
    method: "POST",
    body: buildSliceBody(criteria, size, { page, cursor, edge }),
    cache: "no-store",
    schema: CustomerSliceWireSchema,
    signal,
  });
}

export type CustomerFilterParams = {
  criteria: ReturnType<typeof toCustomerCriteria> &
    Pick<CustomerListParams, "role" | "keyword" | "archived">;
  cursor: string | null;
  size: number;
};

/** 담당자·희망 조건으로 거른 고객. 최근 수정 순이며 서버에 기능(listFilters)이 있을 때만 부른다. */
export function filterCustomers(params: CustomerFilterParams, signal?: AbortSignal) {
  return apiFetch("/api/customers/filter", {
    method: "POST",
    body: params,
    cache: "no-store",
    retry: false,
    schema: CustomerFilterWireSchema,
    signal,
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

export function deleteCustomer(customerId: number, expectedEffect?: ExpectedEffect) {
  return apiFetch(withQuery(`/api/customers/${customerId}`, { expectedEffect }), {
    method: "DELETE",
  });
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
    schema: ConsultationListWireSchema,
  });
}

export function createConsultation(customerId: number, request: ConsultationCreateBody) {
  return apiFetch(`/api/customers/${customerId}/consultations`, {
    method: "POST",
    body: request,
    schema: CustomerConsultationCreateResponseSchema,
  });
}

export function updateConsultation(
  consultationId: number,
  request: ConsultationUpdateBody,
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
    schema: ConsultationRevisionListWireSchema,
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

export function endDemandCondition(conditionId: number, reason: string, version: number) {
  return apiFetch(`/api/demand-conditions/${conditionId}/end`, {
    method: "POST",
    body: { reason },
    headers: ifMatch(version),
    schema: DemandConditionUpdateResponseSchema,
  });
}

export function reopenDemandCondition(conditionId: number, version: number) {
  return apiFetch(`/api/demand-conditions/${conditionId}/reopen`, {
    method: "POST",
    headers: ifMatch(version),
    schema: DemandConditionUpdateResponseSchema,
  });
}

export function deleteDemandCondition(conditionId: number, version: number) {
  return apiFetch(`/api/demand-conditions/${conditionId}`, {
    method: "DELETE",
    headers: ifMatch(version),
  });
}

export function fetchCandidateProperties(conditionId: number) {
  return apiFetch(`/api/demand-conditions/${conditionId}/candidate-properties`, {
    schema: CandidatePropertyFilterResponseSchema,
  });
}

export function listPropertyCategories() {
  return apiFetch("/api/property-categories", { schema: PropertyCategoryListResponseSchema });
}
