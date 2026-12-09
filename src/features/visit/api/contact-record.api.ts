import {
  VisitContactRecordListResponseSchema,
  VisitContactRecordSchema,
} from "@/lib/api/contracts/visit-contact.schema";
import type { VisitContactRecordCreateRequest } from "@/lib/api/contracts/visit-contact.schema";
import { apiFetch } from "@/shared/api/client";

function contactRecordPath(coordinationId: number) {
  return `/api/visit-coordinations/${coordinationId}/contact-records`;
}

/** 최신 기록이 먼저 온다. 페이지는 나뉘지 않는다. */
export function listContactRecords(coordinationId: number) {
  return apiFetch(contactRecordPath(coordinationId), {
    schema: VisitContactRecordListResponseSchema,
  });
}

/** 기록은 추가만 되고 일정은 바뀌지 않는다. 수정·삭제 API는 없다. */
export function createContactRecord(
  coordinationId: number,
  request: VisitContactRecordCreateRequest,
) {
  return apiFetch(contactRecordPath(coordinationId), {
    method: "POST",
    body: request,
    schema: VisitContactRecordSchema,
  });
}
