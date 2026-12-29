import { z } from "zod";

/** 목록과 건물 묶음에 실리는 대표 사진. 작은 그림 주소는 같은 출처의 상대 경로만 받는다. */
export const CoverPhotoSchema = z.object({
  photoId: z.number(),
  thumbnailUrl: z.string().startsWith("/api/").nullish().catch(null),
});
export type CoverPhoto = z.infer<typeof CoverPhotoSchema>;
