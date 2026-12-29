import type { ApiError } from "@/shared/api/api-error";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { WaitButton } from "@/shared/components/feedback/wait-button";

/** 매물 목록 조회가 거부된 상태. 이 동안에는 일괄 처리를 새로 보내지 않는다. */
export type BlockedList = { error: ApiError; recheck: () => void };

/** 결과 창에서 다시 시도할 수 없는 이유와, 결과를 잃지 않고 목록을 다시 확인하는 단추 */
export function BlockedRetryNotice({ blocked }: { blocked: BlockedList }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <FormAlert>
        매물 목록을 불러오지 못해 지금은 다시 시도할 수 없습니다. 목록을 다시 확인한 뒤 이어서
        처리해 주세요.
      </FormAlert>
      <WaitButton
        waitSeconds={blocked.error.retryAfterSeconds ?? 0}
        error={blocked.error}
        busy={false}
        label="목록 다시 확인"
        busyLabel="목록 다시 확인"
        onClick={blocked.recheck}
      />
    </div>
  );
}
