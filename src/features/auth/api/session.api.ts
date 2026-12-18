import { apiFetch } from "@/shared/api/client";

export async function checkSession() {
  // 세션 확인에는 홈 내용이 필요 없으므로 오늘 방문 목록을 1건으로 줄여 대형 사무소의 비용을 피한다.
  await apiFetch<unknown>("/api/home?todayVisitLimit=1");
}
