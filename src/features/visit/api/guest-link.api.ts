import { apiFetch } from "@/shared/api/client";
import type { ApiFetchOptions } from "@/shared/api/client";

type LinkRole = "customer" | "approver";
type LinkOptions<T> = Omit<ApiFetchOptions<T>, "method"> & { method?: "POST" | "PUT" };

const linkPaths: Record<LinkRole, string> = {
  customer: "/api/public/customer-visit-links/access",
  approver: "/api/public/approver-property-links/access",
};

/** 기존 링크의 토큰도 요청 본문으로만 보내고 예전 API 주소로 후퇴하지 않는다. */
export function guestLinkFetch<T>(
  role: LinkRole,
  token: string,
  suffix: string,
  { method, body: payload, ...options }: LinkOptions<T>,
) {
  return apiFetch(linkPaths[role] + suffix + (method ? "" : "/read"), {
    ...options,
    method: method ?? "POST",
    body: payload === undefined ? { token } : { token, payload },
    cache: "no-store",
    retry: false,
  });
}

export type ApproverAccess = string | { token: string; scope: string };

export function approverAccessKey(access: ApproverAccess): string {
  return typeof access === "string" ? access : access.scope;
}

export function approverAccessFetch<T>(
  access: ApproverAccess,
  suffix: string,
  options: LinkOptions<T>,
) {
  return typeof access === "string"
    ? apiFetch(access + suffix, options)
    : guestLinkFetch("approver", access.token, suffix, options);
}
