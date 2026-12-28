"use client";

import { SearchableChoiceField } from "@/shared/components/ui/member-select-field";
import Link from "next/link";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type {
  ApproverConditionBulkApplyResponse,
  ApproverConditionBulkPreviewResponse,
} from "@/lib/api/contracts/visit.schema";
import { describeWriteOutcomeUnknown, isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { Checkbox } from "@/shared/components/ui/select-field";
import { fetchApproverConditions } from "../api/approver.api";
import { applyBulkConditions, portalApprovalBase, previewBulkConditions } from "../api/review.api";
import { usePortalApprovals } from "../hooks/review-queries";
import {
  conditionToForm,
  emptyConditionForm,
  toConditionRequest,
  validateCondition,
  violatedRuleLabel,
} from "../model/conditions";
import type { ConditionErrors, ConditionFormValues } from "../model/conditions";
import { BULK_FAILURE_LABEL, labelOf } from "../model/labels";
import { describeVisitError } from "../model/messages";
import {
  keepsFormOnRefetchError,
  queryFreshness,
  trackConsentRequest,
  useRequiredConsent,
} from "../hooks/required-consent";
import { RequiredConsentBox } from "./required-consent-box";
import { SessionExpiredScreen } from "./approver-account-screen";
import { ConditionForm } from "./condition-form";

const BULK_MAX = 20;

type Preview = ApproverConditionBulkPreviewResponse["items"][number];
type ApplyItem = ApproverConditionBulkApplyResponse["items"][number];

function conditionBody(values: ConditionFormValues, noticeVersion: string) {
  const { impactAcknowledged, acknowledgedNoticeVersion, ...condition } = toConditionRequest(
    values,
    { impactAcknowledged: false, noticeVersion },
  );
  void impactAcknowledged;
  void acknowledgedNoticeVersion;
  return condition;
}

export function ApproverBulkScreen({ initialIds }: { initialIds: number[] }) {
  const query = usePortalApprovals({ fresh: true });
  const consent = useRequiredConsent(
    "approver",
    query.data?.privacyNotice.consent,
    { officeName: null, officeContactPhone: null },
    { ...queryFreshness(query), refetch: () => void query.refetch() },
  );
  const [requested, setSelected] = useState<number[]>(() =>
    [...new Set(initialIds)].slice(0, BULK_MAX),
  );
  const linkedIds = new Set(query.data?.items.map((item) => item.approvalId));
  // 현재 계정의 목록에 없는 주소 매개변수는 보내지 않는다. 연결된 대상의 부분 실패는 서버가 판정한다.
  const selected = requested.filter((id) => linkedIds.has(id));
  const [values, setValues] = useState<ConditionFormValues>(() => emptyConditionForm());
  const [errors, setErrors] = useState<ConditionErrors>({});
  const [loadSource, setLoadSource] = useState("");
  const [previews, setPreviews] = useState<Preview[]>();
  const [acknowledged, setAcknowledged] = useState<number[]>([]);
  const [results, setResults] = useState<ApplyItem[]>();
  const [formError, setFormError] = useState<string>();

  const noticeVersion = query.data?.privacyNotice.noticeVersion ?? "";

  const load = useMutation({
    mutationFn: (approvalId: number) => fetchApproverConditions(portalApprovalBase(approvalId)),
    onSuccess: (condition) => {
      setValues(conditionToForm(condition));
      setErrors({});
      setFormError(undefined);
    },
    onError: (caught) => {
      setLoadSource("");
      setFormError(
        describeVisitError(
          caught,
          "현재 조건을 불러오지 못했습니다. 조건이 없는 매물일 수 있습니다.",
        ),
      );
    },
  });

  const preview = useMutation({
    mutationFn: () =>
      previewBulkConditions({
        approvalIds: selected,
        condition: conditionBody(values, noticeVersion),
      }),
    onSuccess: (response) => {
      setPreviews(response.items);
      setAcknowledged([]);
      setResults(undefined);
      setFormError(undefined);
    },
    onError: (caught) =>
      setFormError(describeVisitError(caught, "영향을 확인하지 못했습니다. 다시 시도해 주세요.")),
  });

  const apply = useMutation({
    retry: false,
    mutationFn: () => {
      const body = {
        approvalIds: selected,
        condition: conditionBody(values, noticeVersion),
        impactAcknowledgedApprovalIds: acknowledged,
        acknowledgedNoticeVersion: noticeVersion,
        ...consent.submitFields,
      };
      return trackConsentRequest(body, () => applyBulkConditions(body));
    },
    onSuccess: (response) => {
      setPreviews(undefined);
      setAcknowledged([]);
      setResults(response.items);
      setFormError(undefined);
    },
    onError: (caught) => {
      // 동의 때문에 거절되면 체크를 풀고 최신 문구를 받으며, 안내는 동의 박스가 한다.
      if (isWriteOutcomeUnknown(caught)) {
        setPreviews(undefined);
        setAcknowledged([]);
        setFormError(describeWriteOutcomeUnknown("내 매물 모아보기", caught));
        void query.refetch();
        return;
      }
      if (consent.recoverFrom(caught)) return;
      setFormError(describeVisitError(caught, "조건을 적용하지 못했습니다. 다시 시도해 주세요."));
    },
  });

  if (query.isPending) return <PageSkeleton label="연결된 매물을 불러오는 중입니다." />;
  if ((query.isError && !keepsFormOnRefetchError(query)) || query.data === undefined) {
    const failure = query.error;
    if (failure instanceof ApiError && failure.status === 401) return <SessionExpiredScreen />;
    return (
      <ErrorScreen
        kind={toErrorScreenKind(failure)}
        error={failure}

        onRetry={() => void query.refetch()}
      />
    );
  }

  const eligible = query.data.items.filter(
    (item) => item.linkState === "LINKED" && item.approvalRole === "PRIMARY" && item.approvalActive,
  );
  const nameOf = (approvalId: number) => {
    const found = query.data.items.find((item) => item.approvalId === approvalId);
    return found?.propertyDisplayName ?? found?.propertyAddress ?? `출입승인 ${approvalId}`;
  };

  // 목록 재조회만으로 매물별 조건 버전 반영 여부를 알 수 없다. 각 매물에서 확인하기 전에는 이 화면에서 재전송하지 않는다.
  const needsReview = apply.isError && isWriteOutcomeUnknown(apply.error);
  const busy = needsReview || load.isPending || preview.isPending || apply.isPending;
  function clearReview() {
    setPreviews(undefined);
    setResults(undefined);
    setAcknowledged([]);
  }

  function toggle(approvalId: number) {
    if (busy) return;
    clearReview();
    if (selected.includes(approvalId)) setSelected(selected.filter((id) => id !== approvalId));
    else if (selected.length < BULK_MAX) setSelected([...selected, approvalId]);
  }

  function runPreview() {
    if (busy) return;
    clearReview();
    setFormError(undefined);
    if (selected.length === 0) {
      setFormError("적용할 출입승인을 선택해 주세요.");
      return;
    }
    const next = validateCondition(values);
    setErrors(next);
    if (Object.keys(next).length > 0) {
      setFormError("입력한 내용을 확인해 주세요.");
      return;
    }
    preview.mutate();
  }

  const needAck = previews?.filter((item) => item.eligible && item.hasImpact) ?? [];
  const canApply =
    !needsReview &&
    !query.isError &&
    previews !== undefined &&
    previews.length === selected.length &&
    selected.every((id) => previews.some((item) => item.approvalId === id)) &&
    needAck.every((item) => acknowledged.includes(item.approvalId));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="조건 일괄 적용"
        description="선택한 여러 매물에 같은 방문 조건을 한 번에 적용합니다."
        actions={
          <Link
            href="/approver/account"
            className="text-caption font-semibold text-primary underline clickable-link"
          >
            내 매물 모아보기
          </Link>
        }
      />
      <FormNotice>
        적용하면 각 출입승인의 기존 조건이 새 버전으로 덮어써지며 이전 버전은 보존됩니다. 기존 날짜
        예외와 날짜별 필수 조건도 함께 바뀝니다. 한 번에 최대 {BULK_MAX}개까지 선택할 수 있고 대표
        승인자로 연결된 출입승인만 선택할 수 있습니다.
      </FormNotice>
      <Card title={`대상 출입승인 ${selected.length}/${BULK_MAX}`}>
        {selected.length !== requested.length ? (
          <p role="status">현재 목록에서 확인할 수 없는 출입승인은 제외했습니다.</p>
        ) : null}
        {eligible.length === 0 ? (
          <p className="text-body text-ink-2">선택할 수 있는 대표 승인자 출입승인이 없습니다.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {eligible.map((item) => (
              <li key={item.approvalId}>
                <Checkbox
                  label={nameOf(item.approvalId)}
                  checked={selected.includes(item.approvalId)}
                  disabled={busy}
                  onCheckedChange={() => toggle(item.approvalId)}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="적용할 조건">
        <div className="flex flex-col gap-4">
          <SearchableChoiceField
            kind="property"
            label="한 매물의 현재 조건 불러오기"
            value={loadSource}
            disabled={busy}
            options={[
              { value: "", label: "선택해 주세요" },
              ...eligible.map((item) => ({
                value: String(item.approvalId),
                label: nameOf(item.approvalId),
              })),
            ]}
            onValueChange={(value) => {
              if (busy) return;
              clearReview();
              setLoadSource(value);
              if (value !== "") load.mutate(Number(value));
            }}
          />
          <ConditionForm
            values={values}
            errors={errors}
            disabled={busy}
            onChange={(next) => {
              if (busy) return;
              setValues(next);
              clearReview();
            }}
          />
        </div>
      </Card>
      {formError ? <FormAlert>{formError}</FormAlert> : null}
      {needsReview ? (
        <FormNotice>
          내 매물 모아보기에서 선택한 각 매물의 현재 조건을 확인해 주세요. 이미 반영된 매물은
          제외하고, 반영되지 않은 매물만 새로 선택해 주세요.
        </FormNotice>
      ) : null}
      <div>
        <Button isLoading={preview.isPending} disabled={busy} onClick={runPreview}>
          영향 미리보기
        </Button>
      </div>
      {previews ? (
        <Card title="미리보기 결과">
          <ul className="flex flex-col gap-3">
            {previews.map((item) => (
              <li key={item.approvalId} className="flex flex-col gap-1 text-body text-ink-2">
                <span className="font-semibold text-ink">
                  {item.propertyDisplayName ?? nameOf(item.approvalId)}
                </span>
                {!item.eligible ? (
                  <span className="text-caption text-danger">
                    적용할 수 없음 ·{" "}
                    {labelOf(BULK_FAILURE_LABEL, item.ineligibleReason ?? "INVALID_CONDITION")}
                  </span>
                ) : item.hasImpact ? (
                  <>
                    <span className="text-caption">
                      영향 받는 확정 방문 {item.affectedItems.length}건
                    </span>
                    <ul className="text-caption">
                      {(
                        item.affectedItems as Array<{
                          scheduleItemId: number;
                          violatedRules: unknown[];
                        }>
                      ).map((entry) => (
                        <li key={entry.scheduleItemId}>
                          방문 {entry.scheduleItemId} ·{" "}
                          {entry.violatedRules.map(violatedRuleLabel).join(", ")}
                        </li>
                      ))}
                    </ul>
                    <Checkbox
                      label={`${nameOf(item.approvalId)} 영향을 확인했습니다`}
                      checked={acknowledged.includes(item.approvalId)}
                      onCheckedChange={(checked) =>
                        setAcknowledged((current) =>
                          checked
                            ? [...current, item.approvalId]
                            : current.filter((id) => id !== item.approvalId),
                        )
                      }
                    />
                  </>
                ) : (
                  <span className="text-caption">영향 없음</span>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-col gap-3">
            <RequiredConsentBox consent={consent} />
            <Button
              isLoading={apply.isPending}
              disabled={busy || !canApply || !consent.canSubmit}
              onClick={() => apply.mutate()}
            >
              선택한 출입승인에 적용
            </Button>
          </div>
        </Card>
      ) : null}
      {results ? (
        <Card title="적용 결과">
          <ul className="flex flex-col gap-2">
            {results.map((item) => (
              <li key={item.approvalId} className="flex flex-wrap items-center gap-2 text-body">
                <span className="text-ink">{nameOf(item.approvalId)}</span>
                {item.result === "APPLIED" ? (
                  <Badge tone="green" className="h-8 min-w-0 px-3 text-caption">
                    적용됨
                  </Badge>
                ) : item.result === "NEEDS_IMPACT_ACK" ? (
                  <Badge tone="amber" className="h-8 min-w-0 px-3 text-caption">
                    영향 확인 필요
                  </Badge>
                ) : (
                  <Badge tone="red" className="h-8 min-w-0 px-3 text-caption">
                    실패
                  </Badge>
                )}
                {item.failureCode ? (
                  <span className="text-caption text-danger">
                    {labelOf(BULK_FAILURE_LABEL, item.failureCode)}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          {results.some((item) => item.result === "NEEDS_IMPACT_ACK") ? (
            <p className="mt-3 text-caption text-ink-2">
              영향 확인 필요 항목은 위 미리보기에서 영향을 확인한 뒤 다시 적용해 주세요.
            </p>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
