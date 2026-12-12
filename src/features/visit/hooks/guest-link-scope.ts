"use client";

import { createContext, useContext, useId } from "react";

export const GuestLinkScope = createContext<string | null>(null);

export function useGuestLinkScope() {
  const scope = useContext(GuestLinkScope);
  const localScope = useId();
  return scope ?? localScope;
}
