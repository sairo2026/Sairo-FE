"use client";

import { useQuery } from "@tanstack/react-query";
import { listContactRecords } from "../api/contact-record.api";

/** visitKeys.all 아래에 두어 조율 화면을 새로 고칠 때 함께 다시 불러온다. */
export const contactRecordKeys = {
  list: (coordinationId: number) => ["visit", "contact-records", coordinationId] as const,
};

export function useContactRecords(coordinationId: number) {
  return useQuery({
    queryKey: contactRecordKeys.list(coordinationId),
    queryFn: () => listContactRecords(coordinationId),
  });
}
