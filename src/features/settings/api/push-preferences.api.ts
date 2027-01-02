import { z } from "zod";
import { ApiError, apiFetch } from "@/shared/api/client";

/** 끌 수 있는 휴대폰 알림 묶음. 서버가 모르는 묶음을 더해도 화면은 아는 것만 보인다. */
export const PUSH_CATEGORIES = ["VISIT", "ASSIGNMENT", "CONTRACT", "DATA", "SUPPORT"] as const;
export type PushCategory = (typeof PUSH_CATEGORIES)[number];
export type PushCategories = Partial<Record<PushCategory, boolean>>;

const PushPreferencesSchema = z.object({ categories: z.record(z.string(), z.boolean()) });
const PATH = "/api/me/push-preferences";

export const pushPreferencesKey = ["settings", "push-preferences"] as const;

/** 휴대폰 알림을 아직 보내지 않는 서버에는 이 주소가 없다. 그때는 설정도 보이지 않는다. */
export async function fetchPushPreferences(): Promise<PushCategories | null> {
  try {
    return (await apiFetch(PATH, { schema: PushPreferencesSchema })).categories;
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.code === "FEATURE_NOT_OPEN"))
      return null;
    throw error;
  }
}

/** 바꿀 묶음만 보내고 저장된 전체 설정을 돌려받는다. */
export async function updatePushPreferences(categories: PushCategories): Promise<PushCategories> {
  return (
    await apiFetch(PATH, { method: "PUT", body: { categories }, schema: PushPreferencesSchema })
  ).categories;
}
