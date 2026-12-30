type PhotoOrder = { photoId: number; sortOrder: number };

const byOrder = (a: PhotoOrder, b: PhotoOrder) =>
  a.sortOrder - b.sortOrder || a.photoId - b.photoId;

/** 대표 사진은 정렬 순서가 가장 앞인 사진이다. 순서가 같으면 먼저 올린 사진이 앞이다. */
export function coverPhotoIdOf(photos: readonly PhotoOrder[]): number | undefined {
  return [...photos].sort(byOrder)[0]?.photoId;
}
