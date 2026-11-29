"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { ApiError } from "@/shared/api/client";
import { Button } from "@/shared/components/ui/button";
import { TextField } from "@/shared/components/ui/text-field";
import { login } from "../api/account.api";
import { formatClock, useCountdown } from "../hooks/use-countdown";
import { describeAuthError } from "@/shared/lib/api-messages";
import { LOGIN_LOCKED_LEAD, LOGIN_MISMATCH_COPY, describeLoginMismatch } from "../model/login-lock";
import type { LoginMismatchView } from "../model/login-lock";
import { landingPathFor, safeNextPath } from "../model/landing";
import { AuthFrame } from "@/shared/components/feedback/form-frame";
import { announceSessionChange } from "@/shared/session/session-broadcast";

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "이메일을 입력해 주세요.")
    .email("이메일 주소를 올바르게 입력해 주세요."),
  password: z.string().min(1, "비밀번호를 입력해 주세요."),
});
type LoginForm = z.infer<typeof loginSchema>;

export function EmailLoginForm({ next }: { next?: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const lock = useCountdown();
  const [formError, setFormError] = useState<string>();
  const [mismatch, setMismatch] = useState<LoginMismatchView>();
  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  const submit = handleSubmit(async (values) => {
    setFormError(undefined);
    setMismatch(undefined);
    try {
      const result = await login({ email: values.email.trim(), password: values.password });
      // 다른 계정이 쓰던 목록과 상세가 남아 보이지 않도록 이전 조회 결과를 모두 지우고 다른 탭에도 알린다.
      announceSessionChange({ type: "signed-in", scope: "member" });
      queryClient.clear();
      router.replace(safeNextPath(next) ?? landingPathFor(result));
    } catch (error) {
      if (error instanceof ApiError && error.code === "LOGIN_LOCKED") {
        lock.start(error.retryAfterSeconds ?? 900);
        setFormError(undefined);
        return;
      }
      if (error instanceof ApiError && error.code === "INVALID_CREDENTIALS") {
        const view = describeLoginMismatch(error.details);
        if (view) setMismatch(view);
        else setFormError(LOGIN_MISMATCH_COPY);
        return;
      }
      setFormError(
        describeAuthError(error, "로그인하지 못했습니다. 잠시 뒤에 다시 시도해 주세요."),
      );
    }
  });

  const isLocked = lock.remaining > 0;

  return (
    <AuthFrame
      title="로그인"
      width="sm"
      variant="login"
      tagline="사이로 계정으로 로그인해 업무를 이어갈 수 있습니다."
    >
      <form noValidate onSubmit={submit} className="flex flex-col">
        <div className="flex flex-col gap-8">
          <Controller
            name="email"
            control={control}
            render={({ field }) => (
              <TextField
                label="이메일 주소"
                value={field.value}
                onValueChange={field.onChange}
                inputMode="email"
                autoComplete="username"
                placeholder="이메일 주소를 입력해 주세요."
                error={errors.email?.message}
              />
            )}
          />
          <Controller
            name="password"
            control={control}
            render={({ field }) => (
              <TextField
                label="비밀번호"
                kind="password"
                showPasswordToggle
                value={field.value}
                onValueChange={field.onChange}
                autoComplete="current-password"
                placeholder="비밀번호를 입력해 주세요."
                error={errors.password?.message ?? formError}
              />
            )}
          />
        </div>
        {mismatch && !isLocked ? (
          <div
            role="alert"
            className="mt-5 flex flex-col gap-1 rounded-control border border-status-error bg-white p-5 text-left text-status-error"
          >
            <p className="text-caption font-semibold">{mismatch.lead}</p>
            <p className="text-caption">{mismatch.count}</p>
          </div>
        ) : null}
        {isLocked ? (
          <div
            role="alert"
            className="mt-5 flex flex-col gap-1 rounded-control border border-status-error bg-white p-5 text-left text-status-error"
          >
            <p className="text-caption font-semibold">{LOGIN_LOCKED_LEAD}</p>
            <p className="text-caption">
              <span role="timer">{formatClock(lock.remaining)}</span> 뒤에 다시 시도해 주세요.
            </p>
          </div>
        ) : null}
        <div className="mt-8 flex justify-center gap-8 text-caption underline">
          <Link href="/password/forgot" className="text-ink-2 hover:text-primary">
            비밀번호 찾기
          </Link>
          <Link href="/signup" className="font-semibold text-primary hover:text-primary-hover">
            회원가입
          </Link>
        </div>
        <div className="mt-10 flex items-center justify-center gap-4">
          <Link
            href="/login"
            className="inline-flex h-12 min-w-[120px] items-center justify-center rounded-control bg-primary-soft px-10 font-medium text-ink-2 hover:bg-primary-line"
          >
            뒤로
          </Link>
          <Button type="submit" isLoading={isSubmitting} disabled={isLocked}>
            로그인하기
          </Button>
        </div>
      </form>
    </AuthFrame>
  );
}
