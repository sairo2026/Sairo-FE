"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "@/shared/api/client";
import { Button } from "@/shared/components/ui/button";
import { TextField } from "@/shared/components/ui/text-field";
import { describeOpsError } from "../../model/ops-errors";
import {
  TRUSTED_DEVICE_LABEL_MAX,
  TRUSTED_DEVICE_POLICY,
  enrollTrustedDevice,
} from "../../trusted-device/trusted-device-api";
import { suggestDeviceLabel } from "../../trusted-device/trusted-device-label";
import { OpsNotice, OpsPublicFrame } from "./ops-public-frame";

function toCopy(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.isStepUpRequired) {
      return "확인 시간이 지나 등록하지 못했습니다. 로그인한 뒤 내 보안에서 등록할 수 있습니다.";
    }
    if (error.status === 409) {
      return `등록하지 못했습니다. 이 기기가 이미 등록되어 있거나 등록 가능한 기기 ${TRUSTED_DEVICE_POLICY.maxDevices}대를 모두 사용 중일 수 있습니다. 내 보안에서 사용하지 않는 기기를 해제할 수 있습니다.`;
    }
  }
  return describeOpsError(error, "신뢰 기기를 등록하지 못했습니다.");
}

/**
 * 2차 인증 직후 서버가 신뢰 기기 기능을 켠 경우에만 보이는 선택 화면.
 * 어떤 선택이나 실패도 로그인을 막지 않고 항상 `onFinished`로 운영 홈에 들어간다.
 * 방금 확인 코드를 통과했으므로 서버가 단계 인증을 5분 동안 인정한다. 그 시간이 지났을 때 확인 코드를 다시 묻지 않고 안내만 한다.
 */
export function OpsTrustedDeviceOffer({
  operatorId,
  onFinished,
}: {
  operatorId: number;
  onFinished: () => void;
}) {
  const [label, setLabel] = useState(() => suggestDeviceLabel());
  const [fieldError, setFieldError] = useState<string>();
  const [failure, setFailure] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;
    const trimmed = label.trim();
    if (trimmed.length === 0) return setFieldError("기기 이름을 입력해 주세요.");
    if (trimmed.length > TRUSTED_DEVICE_LABEL_MAX) {
      return setFieldError(`기기 이름은 ${TRUSTED_DEVICE_LABEL_MAX}자 이하로 입력해 주세요.`);
    }
    setFieldError(undefined);
    setFailure(null);
    setIsPending(true);
    try {
      await enrollTrustedDevice(operatorId, trimmed, { skipStepUp: true });
      onFinished();
    } catch (error) {
      // 기능이 그 사이 꺼졌다면 안내 없이 로그인을 이어 간다.
      if (error instanceof ApiError && error.status === 404) return onFinished();
      setFailure(toCopy(error));
      setIsPending(false);
    }
  }

  const { idleDays, maxDays } = TRUSTED_DEVICE_POLICY;

  return (
    <OpsPublicFrame
      title="이 기기를 신뢰할까요?"
      description={`신뢰 기기로 등록하면 ${idleDays}일 동안 사용하지 않거나 등록 후 ${maxDays}일이 지나기 전까지는 세션이 끝나도 카카오 로그인과 확인 코드 없이 다시 들어올 수 있습니다.`}
    >
      {failure ? <OpsNotice tone="error">{failure}</OpsNotice> : null}
      <ul className="list-disc pl-5 text-caption text-ink-2">
        <li>개인이 사용하는 기기에서만 등록하세요. 공용 PC에서는 이번만 로그인하세요.</li>
        <li>권한 변경이나 환불 같은 중요한 처리는 이 기기에서도 확인 코드를 다시 요구합니다.</li>
        <li>등록한 기기는 내 보안에서 언제든 해제할 수 있고 등록 기록은 감사 로그에 남습니다.</li>
      </ul>
      <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-4">
        <TextField
          label="기기 이름"
          name="label"
          value={label}
          onValueChange={(value) => {
            setLabel(value);
            setFieldError(undefined);
          }}
          autoComplete="off"
          disabled={isPending}
          hint={`예: 사무실 PC. 최대 ${TRUSTED_DEVICE_LABEL_MAX}자까지 입력할 수 있습니다.`}
          error={fieldError}
        />
        <Button type="submit" fullWidth isLoading={isPending}>
          이 기기 신뢰하고 계속
        </Button>
        <Button type="button" variant="cancel" fullWidth disabled={isPending} onClick={onFinished}>
          이번만 로그인하고 계속
        </Button>
      </form>
    </OpsPublicFrame>
  );
}
