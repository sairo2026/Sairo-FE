import type { MonthlySettlementResponse } from "@/lib/api/contracts/work.schema";
import type { DemoActivity } from "./activity";
import { demoPropertySpec } from "./catalog";
import type { DemoCatalog } from "./catalog";
import { kstDate, kstMonth, kstStamp } from "./clock";

type Row = Record<string, unknown>;

const monthOf = (date: string) => date.slice(0, 7);

function monthIndex(yearMonth: string): number {
  const [year, month] = yearMonth.split("-").map(Number);
  return (year ?? 0) * 12 + (month ?? 1);
}

function cycle<T>(pool: T[], count: number): T[] {
  if (pool.length === 0) return [];
  return Array.from({ length: count }, (_, index) => pool[index % pool.length] as T);
}

function distinct(values: number[]): number {
  return new Set(values).size;
}

function addressOf(propertyId: number): string {
  return demoPropertySpec(propertyId).address;
}

/**
 * 월별 정산과 지표 상세를 시연 데이터에서 계산한다. 이번 달은 목록 데이터에서 그대로 세고,
 * 지난달은 사무소가 쌓아 온 이력처럼 보이도록 달 번호로 정한 값을 쓴다.
 * 매물·고객 누적 수는 모든 달에서 등록일로 센다.
 */
export function createDemoSettlement(nowMs: number, catalog: DemoCatalog, activity: DemoActivity) {
  const current = kstMonth(nowMs);
  const currentIndex = monthIndex(current);
  const propertyRows = (yearMonth: string, onlyNew: boolean) =>
    catalog.properties.filter((property) =>
      onlyNew
        ? monthOf(property.createdAt) === yearMonth
        : monthOf(property.createdAt) <= yearMonth,
    );
  const customerRows = (yearMonth: string, onlyNew: boolean) =>
    catalog.customers.filter((customer) =>
      onlyNew
        ? monthOf(customer.createdAt) === yearMonth
        : monthOf(customer.createdAt) <= yearMonth,
    );

  const signedContracts = (yearMonth: string) =>
    catalog.contracts.filter(
      ({ detail }) =>
        detail.contractStatus === "SIGNED" && (detail.signedDate ?? "").startsWith(yearMonth),
    );
  const maturityContracts = (yearMonth: string) =>
    catalog.contracts.filter(
      ({ detail }) =>
        detail.contractStatus === "SIGNED" &&
        detail.dealType !== "SALE" &&
        (detail.leaseEndDate ?? "").startsWith(yearMonth),
    );
  const completedItems = () =>
    activity.coordinations.flatMap((coordination) =>
      (coordination.scheduleItems ?? [])
        .filter((item) => item.result === "COMPLETED" && item.scheduledStartAt)
        .map((item) => ({ coordination, item })),
    );
  const concluded = () =>
    activity.coordinations
      .filter((item) => item.status === "VISIT_COMPLETED" || item.status === "VISIT_INCOMPLETE")
      .map((coordination) => ({
        coordination,
        endedAt:
          coordination.scheduleItems?.[coordination.scheduleItems.length - 1]?.resultRecordedAt ??
          coordination.updatedAt,
      }));
  const firstInquiries = () =>
    activity.consultations.filter((item) => item.consultationType === "FIRST_INQUIRY");

  function feeFigures(yearMonth: string) {
    const fees = signedContracts(yearMonth).flatMap(
      ({ detail }) => catalog.fees[detail.contractId] ?? [],
    );
    const allFees = Object.values(catalog.fees).flat();
    const received = allFees.flatMap((fee) =>
      fee.transactions
        .filter((tx) => !tx.isSuperseded && tx.actualDate.startsWith(yearMonth))
        .map((tx) => ({ fee, tx })),
    );
    const agreed = fees.reduce((sum, fee) => sum + fee.totalAmount, 0);
    const outstanding = fees.reduce(
      (sum, fee) => sum + Math.max(0, fee.totalAmount - fee.netReceivedAmount),
      0,
    );
    return {
      fees,
      received,
      agreed,
      actual: received.reduce((sum, item) => sum + item.tx.amount, 0),
      outstanding,
    };
  }

  function derived(yearMonth: string): Partial<MonthlySettlementResponse> {
    const completed = completedItems().filter(({ item }) =>
      (item.scheduledStartAt ?? "").startsWith(yearMonth),
    );
    const ended = concluded().filter((item) => item.endedAt.startsWith(yearMonth));
    const signed = signedContracts(yearMonth);
    const maturity = maturityContracts(yearMonth);
    const figures = feeFigures(yearMonth);
    return {
      firstInquiryCount: firstInquiries().filter((item) => item.occurredAt.startsWith(yearMonth))
        .length,
      visitCompletedCount: completed.length,
      visitCompletedPropertyCount: distinct(
        completed.flatMap(({ coordination, item }) =>
          coordination.candidateProperties
            .filter((candidate) => candidate.candidatePropertyId === item.candidatePropertyId)
            .map((candidate) => candidate.propertyId),
        ),
      ),
      coordinationEndedCount: ended.length,
      coordinationVisitCompletedCount: ended.filter(
        (item) => item.coordination.status === "VISIT_COMPLETED",
      ).length,
      coordinationVisitIncompleteCount: ended.filter(
        (item) => item.coordination.status === "VISIT_INCOMPLETE",
      ).length,
      contractSignedCount: signed.length,
      contractSignedPropertyCount: distinct(signed.map(({ detail }) => detail.propertyId)),
      leaseMaturityCount: maturity.length,
      leaseMaturityPropertyCount: distinct(maturity.map(({ detail }) => detail.propertyId)),
      agreedFeeTotal: figures.agreed,
      actualFeeReceivedTotal: figures.actual,
      outstandingAmount: figures.outstanding,
      overcollectedAmount: 0,
    };
  }

  function past(yearMonth: string): Partial<MonthlySettlementResponse> {
    const ago = currentIndex - monthIndex(yearMonth);
    const signed = 1 + ((ago * 3) % 4);
    const maturity = 1 + (ago % 3);
    const visits = 4 + ((ago * 5) % 6);
    const incomplete = 1 + (ago % 2);
    const completed = Math.max(1, Math.ceil(visits * 0.7));
    const agreed = signed * 1_250_000;
    const actual = agreed - (ago === 1 ? 800_000 : 0);
    return {
      firstInquiryCount: 3 + (ago % 4),
      visitCompletedCount: visits,
      visitCompletedPropertyCount: Math.max(1, visits - 2),
      coordinationEndedCount: completed + incomplete,
      coordinationVisitCompletedCount: completed,
      coordinationVisitIncompleteCount: incomplete,
      contractSignedCount: signed,
      contractSignedPropertyCount: signed,
      leaseMaturityCount: maturity,
      leaseMaturityPropertyCount: maturity,
      agreedFeeTotal: agreed,
      actualFeeReceivedTotal: actual,
      outstandingAmount: agreed - actual,
      overcollectedAmount: 0,
    };
  }

  function settlement(yearMonth: string): Partial<MonthlySettlementResponse> {
    return {
      propertyCountTotal: propertyRows(yearMonth, false).length,
      customerCountTotal: customerRows(yearMonth, false).length,
      propertyCountNew: propertyRows(yearMonth, true).length,
      customerCountNew: customerRows(yearMonth, true).length,
      propertyCountNewMigrated: 0,
      customerCountNewMigrated: 0,
      agreedFeeUndatedCount: 0,
      asOf: kstStamp(nowMs),
      ...(yearMonth === current ? derived(yearMonth) : past(yearMonth)),
    };
  }

  function inMonth(yearMonth: string, index: number): string {
    return `${yearMonth}-${String(Math.min(27, 3 + index * 3)).padStart(2, "0")}`;
  }

  function detailRows(metric: string, yearMonth: string): Row[] {
    const values = settlement(yearMonth) as Record<string, number>;
    const count = values[metric] ?? 0;
    const isCurrent = yearMonth === current;
    if (metric.startsWith("propertyCount")) {
      if (metric.endsWith("Migrated")) return [];
      return propertyRows(yearMonth, metric === "propertyCountNew").map((property) => ({
        propertyId: property.propertyId,
        propertyName: property.name,
        address: property.address,
        effectiveAt: property.createdAt,
        isMigrated: false,
      }));
    }
    if (metric.startsWith("customerCount")) {
      if (metric.endsWith("Migrated")) return [];
      return customerRows(yearMonth, metric === "customerCountNew").map((customer) => ({
        customerId: customer.customerId,
        customerName: customer.name,
        effectiveAt: customer.createdAt,
        isMigrated: false,
      }));
    }
    const contracts = catalog.contracts.filter(({ detail }) => detail.contractStatus === "SIGNED");
    const visitItems = completedItems();
    const endedPool = concluded();
    switch (metric) {
      case "firstInquiryCount": {
        const pool = firstInquiries();
        const exact = isCurrent
          ? pool.filter((item) => item.occurredAt.startsWith(yearMonth))
          : cycle(pool, count);
        return exact.map((item, index) => ({
          consultationId: item.consultationId,
          customerId: item.customerId,
          customerName: catalog.customers.find((c) => c.customerId === item.customerId)?.name ?? "",
          occurredAt: isCurrent ? item.occurredAt : `${inMonth(yearMonth, index)}T14:00:00+09:00`,
        }));
      }
      case "visitCompletedCount": {
        const rows = isCurrent
          ? visitItems.filter(({ item }) => (item.scheduledStartAt ?? "").startsWith(yearMonth))
          : cycle(visitItems, count);
        return rows.map(({ coordination, item }, index) => {
          const candidate = coordination.candidateProperties.find(
            (entry) => entry.candidatePropertyId === item.candidatePropertyId,
          );
          return {
            coordinationId: coordination.coordinationId,
            scheduleItemId: item.itemId,
            propertyId: candidate?.propertyId ?? 0,
            propertyAddress: candidate?.propertyAddress ?? "",
            customerName: coordination.customerName,
            actualVisitedAt: isCurrent
              ? item.scheduledStartAt
              : `${inMonth(yearMonth, index)}T14:00:00+09:00`,
          };
        });
      }
      case "visitCompletedPropertyCount":
      case "contractSignedPropertyCount":
      case "leaseMaturityPropertyCount": {
        const ids = Array.from({ length: count }, (_, index) => 501 + (index % 12));
        const fromData =
          metric === "visitCompletedPropertyCount"
            ? [
                ...new Set(
                  visitItems
                    .filter(({ item }) => (item.scheduledStartAt ?? "").startsWith(yearMonth))
                    .flatMap(({ coordination, item }) =>
                      coordination.candidateProperties
                        .filter(
                          (candidate) => candidate.candidatePropertyId === item.candidatePropertyId,
                        )
                        .map((candidate) => candidate.propertyId),
                    ),
                ),
              ]
            : [
                ...new Set(
                  (metric === "contractSignedPropertyCount"
                    ? signedContracts(yearMonth)
                    : maturityContracts(yearMonth)
                  ).map(({ detail }) => detail.propertyId),
                ),
              ];
        const properties = isCurrent ? fromData.slice(0, count) : ids;
        return properties.map((propertyId) => ({
          propertyId,
          propertyAddress: addressOf(propertyId),
          visitCompletedCount: metric === "visitCompletedPropertyCount" ? 1 : 0,
          contractCount: metric === "visitCompletedPropertyCount" ? 0 : 1,
        }));
      }
      case "coordinationEndedCount":
      case "coordinationVisitCompletedCount":
      case "coordinationVisitIncompleteCount": {
        const wanted =
          metric === "coordinationVisitCompletedCount"
            ? "VISIT_COMPLETED"
            : metric === "coordinationVisitIncompleteCount"
              ? "VISIT_INCOMPLETE"
              : null;
        const pool = endedPool.filter(
          (item) => wanted === null || item.coordination.status === wanted,
        );
        const rows = isCurrent
          ? pool.filter((item) => item.endedAt.startsWith(yearMonth))
          : cycle(pool, count);
        return rows.map((item, index) => ({
          coordinationId: item.coordination.coordinationId,
          customerName: item.coordination.customerName,
          endedAt: isCurrent ? item.endedAt : `${inMonth(yearMonth, index)}T17:00:00+09:00`,
          endType:
            item.coordination.status === "VISIT_COMPLETED" ? "VISIT_COMPLETED" : "VISIT_INCOMPLETE",
        }));
      }
      case "contractSignedCount": {
        const rows = isCurrent ? signedContracts(yearMonth) : cycle(contracts, count);
        return rows.map(({ detail }, index) => ({
          contractId: detail.contractId,
          propertyId: detail.propertyId,
          propertyAddress: detail.propertyAddress ?? "",
          dealType: detail.dealType,
          signedDate: isCurrent ? (detail.signedDate ?? kstDate(nowMs)) : inMonth(yearMonth, index),
        }));
      }
      case "leaseMaturityCount": {
        const pool = contracts.filter(({ detail }) => detail.dealType !== "SALE");
        const rows = isCurrent ? maturityContracts(yearMonth) : cycle(pool, count);
        return rows.map(({ detail }, index) => ({
          contractId: detail.contractId,
          propertyId: detail.propertyId,
          propertyAddress: detail.propertyAddress ?? "",
          leaseEndDate: isCurrent
            ? (detail.leaseEndDate ?? kstDate(nowMs))
            : inMonth(yearMonth, index),
        }));
      }
      case "agreedFeeTotal": {
        if (isCurrent) {
          return feeFigures(yearMonth).fees.map((fee) => {
            const contract = catalog.contracts.find(({ detail }) =>
              [...detail.sellerLandlordParties, ...detail.buyerTenantParties].some(
                (party) => party.partyId === fee.payerPartyId,
              ),
            )?.detail;
            return {
              feeId: fee.feeId,
              contractId: contract?.contractId ?? 0,
              propertyAddress: contract?.propertyAddress ?? "",
              payerName: fee.payerName,
              balanceDueDate: contract?.balanceDueDate ?? null,
              agreedFeeAmount: fee.totalAmount,
            };
          });
        }
        const total = values.agreedFeeTotal ?? 0;
        const rows = Math.max(1, values.contractSignedCount ?? 1);
        const each = Math.floor(total / rows);
        return cycle(contracts, rows).map(({ detail }, index) => ({
          feeId: 1000 + index,
          contractId: detail.contractId,
          propertyAddress: detail.propertyAddress ?? "",
          payerName: detail.sellerLandlordParties[0]?.name ?? "",
          balanceDueDate: inMonth(yearMonth, index),
          agreedFeeAmount: index === 0 ? total - each * (rows - 1) : each,
        }));
      }
      case "agreedFeeUndatedCount":
        return [];
      case "actualFeeReceivedTotal": {
        if (isCurrent) {
          return feeFigures(yearMonth).received.map(({ fee, tx }) => {
            const contract = catalog.contracts.find(({ detail }) =>
              [...detail.sellerLandlordParties, ...detail.buyerTenantParties].some(
                (party) => party.partyId === fee.payerPartyId,
              ),
            )?.detail;
            return {
              transactionId: tx.transactionId,
              feeId: fee.feeId,
              contractId: contract?.contractId ?? 0,
              propertyAddress: contract?.propertyAddress ?? "",
              payerName: fee.payerName,
              transactionType: tx.transactionType,
              amount: tx.amount,
              actualDate: tx.actualDate,
            };
          });
        }
        const total = values.actualFeeReceivedTotal ?? 0;
        const rows = Math.max(1, values.contractSignedCount ?? 1);
        const each = Math.floor(total / rows);
        return cycle(contracts, rows).map(({ detail }, index) => ({
          transactionId: 2000 + index,
          feeId: 1000 + index,
          contractId: detail.contractId,
          propertyAddress: detail.propertyAddress ?? "",
          payerName: detail.sellerLandlordParties[0]?.name ?? "",
          transactionType: "RECEIPT",
          amount: index === 0 ? total - each * (rows - 1) : each,
          actualDate: inMonth(yearMonth, index),
        }));
      }
      default: {
        const total = values[metric] ?? 0;
        if (total <= 0) return [];
        if (isCurrent) {
          return feeFigures(yearMonth)
            .fees.filter((fee) => fee.totalAmount > fee.netReceivedAmount)
            .map((fee) => {
              const contract = catalog.contracts.find(({ detail }) =>
                [...detail.sellerLandlordParties, ...detail.buyerTenantParties].some(
                  (party) => party.partyId === fee.payerPartyId,
                ),
              )?.detail;
              return {
                payerPartyId: fee.payerPartyId,
                payerName: fee.payerName,
                payerType: fee.payerType,
                contractId: contract?.contractId ?? 0,
                propertyAddress: contract?.propertyAddress ?? "",
                billedTotal: fee.totalAmount,
                netReceivedTotal: fee.netReceivedAmount,
                balanceAmount: fee.totalAmount - fee.netReceivedAmount,
              };
            });
        }
        const detail = contracts[0]?.detail;
        return [
          {
            payerPartyId: detail?.sellerLandlordParties[0]?.partyId ?? 0,
            payerName: detail?.sellerLandlordParties[0]?.name ?? "",
            payerType: "SELLER_LANDLORD",
            contractId: detail?.contractId ?? 0,
            propertyAddress: detail?.propertyAddress ?? "",
            billedTotal: total + 1_250_000,
            netReceivedTotal: 1_250_000,
            balanceAmount: total,
          },
        ];
      }
    }
  }

  return {
    officeCreatedYearMonth: kstMonth(nowMs, -6),
    settlementOverride: settlement,
    detailRowsOverride: detailRows,
  };
}
