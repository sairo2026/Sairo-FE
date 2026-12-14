"use client";

import { useSyncExternalStore } from "react";
import { ApproverLinkScreen } from "./approver-link-screen";
import { CustomerLinkScreen } from "./customer-link-screen";

function subscribeToFragment(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function browserToken(): string {
  return window.location.hash.slice(1);
}

function serverToken(): undefined {
  return undefined;
}

export function GuestFragmentScreen({ role }: { role: "customer" | "approver" }) {
  const token = useSyncExternalStore(subscribeToFragment, browserToken, serverToken);
  if (token === undefined) {
    return (
      <p role="status" className="text-body text-ink-2">
        방문 링크 확인 중
      </p>
    );
  }
  return role === "customer" ? (
    <CustomerLinkScreen token={token} />
  ) : (
    <ApproverLinkScreen token={token} />
  );
}
