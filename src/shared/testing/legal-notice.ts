import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { expect } from "vitest";
import { mockLegalNoticeCatalogItems } from "@/mocks/handlers/legal-notices";
import { server } from "@/mocks/server";

/** 시험에서 고지 상자의 확인 체크박스를 찾는다. 같은 라벨이 둘 이상이면 범위(scope)를 좁혀 부른다. */
export function legalNoticeCheckbox(label = "위 내용을 확인했습니다.", scope?: HTMLElement) {
  const root = scope ? within(scope) : screen;
  return root.getByRole("checkbox", { name: label });
}

/**
 * 법적 고지 확인 체크박스를 눌러 확인한 상태로 만든다. 체크박스는 서버 카탈로그를 받은 뒤에야 활성화되므로
 * 활성화될 때까지 기다린다.
 */
export async function confirmLegalNotice(
  user: UserEvent,
  label = "위 내용을 확인했습니다.",
  scope?: HTMLElement,
) {
  const root = scope ? within(scope) : screen;
  const checkbox = await root.findByRole("checkbox", { name: label });
  await waitFor(() => expect((checkbox as HTMLInputElement).disabled).toBe(false));
  await user.click(checkbox);
}

/**
 * 모의 서버가 받은 요청을 모아 둔다. 응답은 원래 핸들러가 그대로 준다. 시험이 끝나면
 * `stopRecordingRequests()`로 정리한다.
 */
export function recordRequests(method: string, pathPattern: RegExp) {
  const seen: Request[] = [];
  server.events.on("request:start", ({ request }) => {
    if (request.method !== method) return;
    if (!pathPattern.test(new URL(request.url).pathname)) return;
    seen.push(request.clone());
  });
  return {
    /** JSON 본문 목록. 본문이 없으면 빈 객체. */
    async json(): Promise<Array<Record<string, unknown>>> {
      return Promise.all(
        seen.map(async (request) => {
          const text = await request.clone().text();
          return text ? (JSON.parse(text) as Record<string, unknown>) : {};
        }),
      );
    },
    /**
     * multipart 본문의 파일이 아닌 칸을 이름별 값 목록으로 돌려준다. 시험 환경의 FormData 구현이 달라 본문 글자를 직접
     * 나눈다.
     */
    async fields(): Promise<Array<Record<string, string[]>>> {
      return Promise.all(
        seen.map(async (request) => {
          const text = await request.clone().text();
          const result: Record<string, string[]> = {};
          const part =
            /Content-Disposition: form-data; name="([^"]+)"(?!; filename)\r\n\r\n([^\r]*)\r\n--/gi;
          for (const match of text.matchAll(part)) {
            const [, name = "", value = ""] = match;
            (result[name] ??= []).push(value);
          }
          return result;
        }),
      );
    },
    count: () => seen.length,
  };
}

export function stopRecordingRequests() {
  server.events.removeAllListeners();
}

/** 서버 카탈로그가 그 경로에 준 항목 코드·버전·내용 해시. 요청 본문은 이 값을 그대로 돌려보내야 한다. */
export async function catalogConfirmation(routeCode: string) {
  const items = await mockLegalNoticeCatalogItems();
  const item = items.find((candidate) => candidate.routeCode === routeCode);
  return {
    itemCode: item?.itemCode,
    version: item?.version,
    contentHash: item?.contentHash,
  };
}
