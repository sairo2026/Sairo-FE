"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import type { VisitOverlap } from "@/lib/api/contracts/visit.schema";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { isWriteOutcomeUnknown, withWriteReference } from "@/shared/lib/write-outcome";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import type { CoordinationDetail } from "../api/coordination-wire";
import { linkDirectRecordCustomers } from "../api/direct-record.api";
import { invalidateVisitSchedule } from "../hooks/visit-queries";
import {
  describeOverlapKinds,
  DIRECT_RECORD_COPY,
  DIRECT_RECORD_MAX_CUSTOMERS,
} from "../model/direct-record";
import { describeVisitError, isApiCode } from "../model/messages";
import { formatVisitRange } from "../model/time";
import { DirectRecordCustomers } from "./direct-record-customers";
import type { PickedCustomer } from "./pickers";

type DirectRecord = NonNullable<CoordinationDetail["directRecord"]>;

/** 직접 기록한 방문의 출처와 고객. 승인과 동의는 확인하지 않은 것으로만 보여 준다. */
export function DirectRecordSection({
  detail,
  record,
}: {
  detail: CoordinationDetail;
  record: DirectRecord;
}) {
  const queryClient = useQueryClient();
  const { role, isReadOnly } = useOfficeAccess();
  const [picked, setPicked] = useState<PickedCustomer[]>([]);
  const [error, setError] = useState<string>();
  const [overlaps, setOverlaps] = useState<VisitOverlap[]>([]);
  const remaining = DIRECT_RECORD_MAX_CUSTOMERS - record.customers.length;
  const link = useMutation({
    // 이미 연결된 고객은 서버가 무시하고 version이 다르면 거절하므로, 결과를 모르면 최신 상태를 보고 다시 누르게 한다.
    retry: false,
    mutationFn: () =>
      linkDirectRecordCustomers(
        detail.coordinationId,
        picked.map((item) => item.customerId),
        detail.version,
      ),
    onSuccess: async (saved) => {
      setPicked([]);
      setOverlaps(saved.overlaps ?? []);
      setError(undefined);
      await invalidateVisitSchedule(queryClient);
    },
    onError: async (caught) => {
      setError(
        isWriteOutcomeUnknown(caught)
          ? withWriteReference(
              "연결되었는지 확인하지 못했습니다. 위의 고객 목록을 확인하고, 없으면 다시 연결해 주세요.",
              caught,
            )
          : isApiCode(caught, "VERSION_CONFLICT")
            ? "그 사이 이 방문이 바뀌었습니다. 최신 내용을 확인하고 다시 연결해 주세요."
            : describeVisitError(caught, "고객을 연결하지 못했습니다. 다시 시도해 주세요."),
      );
      await invalidateVisitSchedule(queryClient);
    },
  });
  const isDeputy = role === "DEPUTY";

  return (
    <section aria-labelledby="direct-record-title" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="direct-record-title" className="text-h3 font-semibold text-ink">
          {DIRECT_RECORD_COPY.title}
        </h2>
        <p className="text-caption text-ink-2">
          {record.recordedByName ? `${record.recordedByName} · ` : ""}
          {formatSeoulDateTime(record.recordedAt)} 기록
        </p>
      </div>
      <FormNotice announce={false}>{DIRECT_RECORD_COPY.unverified}</FormNotice>
      {record.customers.length === 0 ? (
        <p className="text-body text-ink-2">연결한 고객이 없습니다.</p>
      ) : (
        <ul aria-label="함께 방문한 고객" className="flex flex-col gap-2">
          {record.customers.map((customer) => (
            <li key={customer.customerId} className="flex flex-wrap items-center gap-2 text-body">
              {isDeputy ? (
                <span className="font-semibold text-ink">{customer.customerName}</span>
              ) : (
                <Link
                  href={`/customers/${customer.customerId}`}
                  className="font-semibold text-primary hover:underline"
                >
                  {customer.customerName}
                </Link>
              )}
              {customer.representative ? (
                <Badge tone="blue" statusGroup={null}>
                  대표 고객
                </Badge>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {!isDeputy && !isReadOnly && remaining > 0 ? (
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <h3 className="text-body font-semibold text-ink">고객 연결</h3>
          {record.customers.length === 0 ? (
            <p className="text-caption text-ink-2">
              첫 번째로 고른 고객이 대표 고객이 되며 연결한 뒤에는 바꿀 수 없습니다.
            </p>
          ) : null}
          <DirectRecordCustomers
            picked={picked}
            max={remaining}
            excludedIds={record.customers.map((customer) => customer.customerId)}
            hasRepresentative={record.customers.some((customer) => customer.representative)}
            disabled={link.isPending}
            onChange={(next) => {
              setPicked(next);
              setError(undefined);
            }}
          />
          <div>
            <Button
              size="sm"
              disabled={picked.length === 0}
              isLoading={link.isPending}
              onClick={() => link.mutate()}
            >
              고른 고객 연결
            </Button>
          </div>
        </div>
      ) : null}
      {overlaps.length > 0 ? (
        <FormNotice>
          고객을 연결했습니다. 같은 시간에 확정된 방문이 있으니 확인해 주세요.{" "}
          {overlaps
            .map(
              (overlap) =>
                `${formatVisitRange(overlap.startAt, overlap.endAt, true)} (${describeOverlapKinds(overlap.kinds)})`,
            )
            .join(", ")}
        </FormNotice>
      ) : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
    </section>
  );
}
