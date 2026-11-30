"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { ApiError } from "@/shared/api/client";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { TextField } from "@/shared/components/ui/text-field";
import { describeApiError } from "@/shared/lib/error-copy";
import { rememberStepUpReturn } from "@/shared/lib/step-up-return";
import { fetchMe } from "../api/account.api";
import { KAKAO_STEP_UP_START_PATH, stepUpWithPassword } from "../api/auth-context.api";

const stepUpFormSchema = z.object({ password: z.string().min(1, "비밀번호를 입력해 주세요.") });
type StepUpForm = z.infer<typeof stepUpFormSchema>;

function toErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "INVALID_CREDENTIALS") return "비밀번호가 맞지 않습니다.";
    if (error.status === 429) {
      return error.retryAfterSeconds
        ? `시도가 너무 많습니다. ${error.retryAfterSeconds}초 뒤에 다시 시도해 주세요.`
        : "시도가 너무 많습니다. 잠시 뒤에 다시 시도해 주세요.";
    }
  }
  return describeApiError(error, "재인증하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.");
}

const meQueryKey = ["auth", "me"] as const;

function startKakaoStepUp() {
  rememberStepUpReturn(window.location.pathname + window.location.search);
  window.location.assign(KAKAO_STEP_UP_START_PATH);
}

/** 결제수단 변경, 대표 이전 같은 중요한 작업 전에 10분 안에 본인을 다시 확인한다. */
export function StepUpDialog({
  onSuccess,
  onCancel,
}: {
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const {
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<StepUpForm>({
    resolver: zodResolver(stepUpFormSchema),
    defaultValues: { password: "" },
  });

  // 로그인 방법을 아직 모르거나 조회하지 못하면 비밀번호 입력과 카카오 확인을 모두 열어 둔다.
  const meQuery = useQuery({ queryKey: meQueryKey, queryFn: fetchMe });
  const methods = meQuery.data?.loginMethods;
  const isKnown = Boolean(methods?.includes("EMAIL") || methods?.includes("KAKAO"));
  const hasPassword = !isKnown || Boolean(methods?.includes("EMAIL"));
  const hasKakao = !isKnown || Boolean(methods?.includes("KAKAO"));
  const isKakaoOnly = !hasPassword;

  const submitPassword = handleSubmit(async ({ password }) => {
    try {
      await stepUpWithPassword({ password });
      onSuccess();
    } catch (caught) {
      setError("password", { message: toErrorMessage(caught) });
    }
  });

  const submit = isKakaoOnly
    ? (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        startKakaoStepUp();
      }
    : submitPassword;

  return (
    <Modal isOpen title="본인 확인이 필요합니다" onClose={onCancel} size="form" compactTitleGap>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <p>
          {isKakaoOnly
            ? "확인을 누르면 카카오 계정으로 본인 확인을 진행합니다."
            : "비밀번호를 입력해 본인 확인을 진행해 주세요."}
        </p>
        {hasPassword ? (
          <Controller
            name="password"
            control={control}
            render={({ field }) => (
              <TextField
                label="비밀번호"
                kind="password"
                value={field.value}
                onValueChange={field.onChange}
                error={errors.password?.message}
                autoComplete="current-password"
              />
            )}
          />
        ) : null}
        <div className="mt-6 flex flex-wrap justify-center gap-4">
          <Button variant="cancel" onClick={onCancel}>
            취소
          </Button>
          <Button type="submit" isLoading={isSubmitting}>
            확인
          </Button>
        </div>
        {hasPassword && hasKakao ? (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={startKakaoStepUp}
              className="text-caption font-semibold text-primary hover:underline"
            >
              카카오 계정으로 확인
            </button>
          </div>
        ) : null}
      </form>
    </Modal>
  );
}
