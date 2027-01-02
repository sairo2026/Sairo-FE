"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { OfficeDetailResponse } from "@/lib/api/contracts/office.schema";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList, MutedNote } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { TextField } from "@/shared/components/ui/text-field";
import { normalizeContactNumber } from "@/shared/lib/format";
import { isWriteOutcomeUnknown, withWriteReference } from "@/shared/lib/write-outcome";
import { updateBusinessContact } from "../api/office-extra.api";
import { officeKeys } from "../hooks/office-queries";
import { describeOfficeError, fieldErrorMap } from "../model/messages";
import { isValidPhone } from "../model/validation";

function customerView(office: OfficeDetailResponse, isOwner: boolean): string {
  if (office.customerContactPhone) return office.customerContactPhone;
  if (office.customerContactSource === "REPRESENTATIVE") {
    return isOwner ? "대표 번호" : "대표 번호 (번호는 표시하지 않습니다)";
  }
  return "보이는 번호가 없습니다.";
}

/** 고객과 승인자에게 보이는 번호를 대표 개인 번호와 따로 정한다. 이 값을 주는 서버에서만 보인다. */
export function BusinessContactCard({
  office,
  isOwner,
  isReadOnly,
}: {
  office: OfficeDetailResponse;
  isOwner: boolean;
  isReadOnly: boolean;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const [isClearing, setIsClearing] = useState(false);
  const [error, setError] = useState<string>();
  const save = useMutation({
    retry: false,
    mutationFn: (phone: string | null) => updateBusinessContact(phone, office.version),
    onSuccess: () => {
      setDraft(null);
      setError(undefined);
    },
    onError: (caught) =>
      setError(
        isWriteOutcomeUnknown(caught)
          ? withWriteReference(
              "저장되었는지 확인하지 못했습니다. 위에 보이는 번호를 확인하고, 바뀌지 않았다면 다시 저장해 주세요.",
              caught,
            )
          : (fieldErrorMap(caught).businessContactPhone ??
              describeOfficeError(
                caught,
                "업무 연락처를 저장하지 못했습니다. 다시 시도해 주세요.",
              )),
      ),
    onSettled: async () => {
      setIsClearing(false);
      await queryClient.invalidateQueries({ queryKey: officeKeys.current });
    },
  });
  if (office.businessContactPhone === undefined) return null;

  function submit() {
    const phone = (draft ?? "").trim();
    if (!isValidPhone(phone)) {
      setError("연락처는 숫자 7~15자리로 입력해 주세요.");
      return;
    }
    setError(undefined);
    save.mutate(normalizeContactNumber(phone) ?? phone);
  }

  const canEdit = isOwner && !isReadOnly;
  return (
    <Card title="고객에게 보이는 연락처">
      <div className="flex flex-col gap-4">
        <MutedNote>
          방문 링크와 방문 일정, 승인자 화면, 고객 동의 안내에 사무소 번호로 나갑니다.
        </MutedNote>
        <DetailList
          items={[
            { label: "업무 연락처", value: office.businessContactPhone ?? "정하지 않음" },
            { label: "지금 보이는 번호", value: customerView(office, isOwner) },
          ]}
        />
        {isOwner && office.customerContactSource === "REPRESENTATIVE" ? (
          <FormNotice announce={false}>
            고객에게 대표 번호가 보입니다. 업무 연락처를 정하면 그 번호가 보입니다.
          </FormNotice>
        ) : null}
        {save.isSuccess && draft === null ? (
          <FormNotice>
            {save.variables === null ? "업무 연락처를 지웠습니다." : "업무 연락처를 저장했습니다."}
          </FormNotice>
        ) : null}
        {canEdit && draft !== null ? (
          <form
            noValidate
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <TextField
              label="업무 연락처"
              kind="tel"
              allowInternational
              disabled={save.isPending}
              value={draft}
              onValueChange={(next) => {
                setDraft(next);
                setError(undefined);
              }}
              error={error}
            />
            <div className="flex gap-2">
              <Button type="submit" size="sm" isLoading={save.isPending}>
                업무 연락처 저장
              </Button>
              <Button
                variant="cancel"
                size="sm"
                disabled={save.isPending}
                onClick={() => {
                  setDraft(null);
                  setError(undefined);
                }}
              >
                취소
              </Button>
            </div>
          </form>
        ) : (
          <>
            {error ? <FormAlert>{error}</FormAlert> : null}
            {canEdit ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outlined"
                  size="sm"
                  onClick={() => {
                    save.reset();
                    setError(undefined);
                    setDraft(office.businessContactPhone ?? "");
                  }}
                >
                  {office.businessContactPhone ? "업무 연락처 변경" : "업무 연락처 정하기"}
                </Button>
                {office.businessContactPhone ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      save.reset();
                      setError(undefined);
                      setIsClearing(true);
                    }}
                  >
                    업무 연락처 지우기
                  </Button>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
      <ConfirmDialog
        isOpen={isClearing}
        title="업무 연락처 지우기"
        message="지우면 고객과 승인자에게 대표 번호가 보입니다."
        confirmLabel="지우기"
        isPending={save.isPending}
        onConfirm={() => save.mutate(null)}
        onCancel={() => setIsClearing(false)}
      />
    </Card>
  );
}
