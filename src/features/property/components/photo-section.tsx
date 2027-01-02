"use client";

import { PhotoPreview } from "./photo-preview";
import { PHOTO_MAX_BYTES, PHOTO_MAX_LABEL } from "../model/photo-limit";
import { useId } from "react";
import type { ReactNode } from "react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { TextField } from "@/shared/components/ui/text-field";
import { PROPERTY_ENTRY_COPY } from "@/shared/legal/notice-copy";

export const PHOTO_MAX_COUNT = 20;
// 서버는 새 사진을 현재 최대 정렬 순서 + 1에 넣는다. 자동 배정할 자리를 남긴다.
const MAX_SERVER_ORDER = 2_147_483_647;
const MAX_MANUAL_ORDER = MAX_SERVER_ORDER - PHOTO_MAX_COUNT;

export function canAppendPhotoOrder(photos: readonly { sortOrder: number }[], count: number) {
  return photos.every((photo) => photo.sortOrder <= MAX_SERVER_ORDER - count);
}

export { PHOTO_MAX_BYTES };
const PHOTO_MIME = ["image/jpeg", "image/png", "image/webp"];
const PHOTO_EXTENSION = /\.(jpe?g|png|webp)$/i;

export function validatePhotoFile(file: File, currentCount: number): string | undefined {
  if (currentCount >= PHOTO_MAX_COUNT) return `사진은 ${PHOTO_MAX_COUNT}장까지 올릴 수 있습니다.`;
  if (file.size === 0) return "빈 파일은 올릴 수 없습니다. 사진을 다시 선택해 주세요.";
  const isAllowedType = file.type
    ? PHOTO_MIME.includes(file.type)
    : PHOTO_EXTENSION.test(file.name);
  if (!isAllowedType) return "JPG, PNG, WebP 형식의 사진만 올릴 수 있습니다.";
  if (file.size > PHOTO_MAX_BYTES) return `사진은 한 장에 ${PHOTO_MAX_LABEL} 이하여야 합니다.`;
  return undefined;
}

export function selectPhotoFiles(files: File[], count: number) {
  const accepted: File[] = [];
  let error: string | undefined;
  for (const file of files) {
    const problem = validatePhotoFile(file, count + accepted.length);
    if (problem) error ??= problem;
    else if (accepted.includes(file)) error ??= "같은 파일은 한 번만 선택해 주세요.";
    else accepted.push(file);
  }
  const skipped = files.length - accepted.length;
  if (error && files.length > 1) error = `${skipped}장 제외. ${error}`;
  return { accepted, error };
}

function createPreviewUrl(file: File): string | null {
  try {
    return typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null;
  } catch {
    return null;
  }
}

export type QueuedPhoto = {
  key: string;
  file: File;
  description: string;
  previewUrl: string | null;
};

export function toQueuedPhoto(file: File, key: string): QueuedPhoto {
  return { key, file, description: "", previewUrl: createPreviewUrl(file) };
}

function PhotoPicker({
  count,
  isBusy,
  onPick,
}: {
  count: number;
  isBusy?: boolean;
  onPick: (files: File[]) => void;
}) {
  const noticeId = useId();
  const disabled = Boolean(isBusy) || count >= PHOTO_MAX_COUNT;

  // 장수는 사진 카드 제목 줄("0 / 20장")에 보이므로 업로드 상자에는 올리는 방법과 형식만 둔다.
  // 안내는 화면에서는 상자 아래에 보이지만 화면 낭독기가 파일을 고르기 전에 읽도록 문서 순서는 앞에 둔다.
  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <p id={noticeId} className="order-last text-caption text-ink-2">
        {PROPERTY_ENTRY_COPY.photoNoticeSummary}
      </p>
      <label
        className="relative flex h-40 w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-ink-3 bg-surface p-4 text-center text-caption font-semibold text-primary hover:bg-primary-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary has-disabled:cursor-not-allowed has-disabled:text-ink-3"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (!disabled && event.dataTransfer.files.length > 0)
            onPick(Array.from(event.dataTransfer.files));
        }}
      >
        클릭하거나 끌어다 놓아 올리기
        <span className="font-normal text-ink-2">JPG, PNG, WebP · 장당 {PHOTO_MAX_LABEL} 이하</span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          disabled={disabled}
          className="sr-only"
          aria-label="사진 파일 선택"
          aria-describedby={noticeId}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (files.length > 0) onPick(files);
          }}
        />
      </label>
    </div>
  );
}

function Thumb({ url, alt }: { url: string | null; alt: string }) {
  if (url === null) {
    return (
      <div className="flex h-32 items-center justify-center bg-surface text-caption text-muted">
        미리보기 없음
      </div>
    );
  }
  return <PhotoPreview url={url} alt={alt} />;
}

/** picker는 업로드 상자와 오류만, list는 올린 사진 목록만 그린다. 기본값 all은 둘 다 그린다. */
export type PhotoPart = "all" | "picker" | "list";

export function QueuedPhotoList({
  photos,
  error,
  isBusy,
  onAdd,
  onChange,
  onRemove,
  part = "all",
}: {
  photos: QueuedPhoto[];
  isBusy?: boolean;
  error?: string;
  onAdd: (files: File[]) => void;
  onChange: (key: string, description: string) => void;
  onRemove: (key: string) => void;
  part?: PhotoPart;
}) {
  return (
    <div className="flex flex-col gap-4">
      {part !== "list" ? (
        <PhotoPicker count={photos.length} isBusy={isBusy} onPick={onAdd} />
      ) : null}
      {error && part !== "list" ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
      {photos.length > 0 && part !== "picker" ? (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[1200px]:grid-cols-1">
          {photos.map((photo, index) => (
            <li
              key={photo.key}
              className="flex flex-col gap-2 rounded-card-flat border border-line p-3"
            >
              <Thumb url={photo.previewUrl} alt={`${photo.file.name} 미리보기`} />
              <p className="text-caption text-ink-2">
                {index + 1}번째 · {photo.file.name}
              </p>
              <TextField
                label="사진 설명"
                value={photo.description}
                disabled={isBusy}
                maxLength={500}
                onValueChange={(value) => onChange(photo.key, value)}
              />
              <Button
                disabled={isBusy}
                variant="ghost"
                size="sm"
                onClick={() => onRemove(photo.key)}
              >
                목록에서 빼기
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export type SavedPhoto = {
  propertyId: number;
  photoId: number;
  url: string;
  description: string | null;
  sortOrder: number;
};

export type PhotoEdit = { description: string; sortOrder: string };

export function SavedPhotoList({
  drafts,
  onDraft,
  photos,
  error,
  isBusy,
  onAdd,
  onSave,
  onDelete,
  cover,
  part = "all",
}: {
  drafts: Record<number, PhotoEdit>;
  onDraft: (id: number, draft: PhotoEdit | undefined) => void;
  photos: SavedPhoto[];
  error?: string;
  isBusy: boolean;
  onAdd: (files: File[]) => void;
  onSave: (photoId: number, description: string, sortOrder: number) => void;
  onDelete: (photoId: number) => void;
  /** 주면 대표 사진을 표시하고 다른 사진을 대표로 정하는 단추를 보인다. */
  cover?: { photoId: number | undefined; onChange: (photoId: number) => void };
  part?: PhotoPart;
}) {
  const hasDraft = Object.keys(drafts).length > 0;
  return (
    <div className="flex flex-col gap-4">
      {part !== "list" ? (
        <PhotoPicker count={photos.length} isBusy={isBusy} onPick={onAdd} />
      ) : null}
      {error && part !== "list" ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
      {part === "picker" ? null : photos.length === 0 ? (
        <p className="text-caption text-ink-2">등록된 사진이 없습니다.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[1200px]:grid-cols-1">
          {photos.map((photo) => (
            <SavedPhotoItem
              key={`${photo.photoId}-${photo.description ?? ""}-${photo.sortOrder}`}
              photo={photo}
              draft={drafts[photo.photoId]}
              onDraft={onDraft}
              isBusy={isBusy}
              onSave={onSave}
              onDelete={onDelete}
              coverAction={
                !cover ? null : cover.photoId === photo.photoId ? (
                  <Badge tone="blue">대표 사진</Badge>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    // 저장하지 않은 순서가 남아 있으면 나중에 그 순서로 덮어써 대표가 다시 바뀐다.
                    disabled={isBusy || hasDraft}
                    aria-label={`${photo.description ?? `매물 사진 ${photo.sortOrder}`} 대표 사진으로 지정`}
                    onClick={() => cover.onChange(photo.photoId)}
                  >
                    대표 사진으로 지정
                  </Button>
                )
              }
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function SavedPhotoItem({
  draft,
  onDraft,
  photo,
  isBusy,
  onSave,
  onDelete,
  coverAction,
}: {
  draft?: PhotoEdit;
  onDraft: (id: number, draft: PhotoEdit | undefined) => void;
  photo: SavedPhoto;
  isBusy: boolean;
  onSave: (photoId: number, description: string, sortOrder: number) => void;
  onDelete: (photoId: number) => void;
  coverAction: ReactNode;
}) {
  const description = draft?.description ?? photo.description ?? "";
  const sortOrder = draft?.sortOrder ?? String(photo.sortOrder);
  function update(next: PhotoEdit) {
    const restored =
      next.description === (photo.description ?? "") && next.sortOrder === String(photo.sortOrder);
    onDraft(photo.photoId, restored ? undefined : next);
  }
  const isChanged =
    description !== (photo.description ?? "") || sortOrder !== String(photo.sortOrder);
  const isOrderValid =
    /^\d+$/.test(sortOrder) && Number(sortOrder) > 0 && Number(sortOrder) <= MAX_MANUAL_ORDER;
  return (
    <li className="flex flex-col gap-2 rounded-card-flat border border-line p-3">
      <PhotoPreview
        url={photo.url}
        saved={{ propertyId: photo.propertyId, photoId: photo.photoId }}
        alt={photo.description ?? `매물 사진 ${photo.sortOrder}`}
      />
      {coverAction ? <div>{coverAction}</div> : null}
      <TextField
        label="사진 설명"
        value={description}
        maxLength={500}
        disabled={isBusy}
        onValueChange={(description) => update({ description, sortOrder })}
      />
      <TextField
        label="정렬 순서"
        kind="number"
        value={sortOrder}
        disabled={isBusy}
        onValueChange={(sortOrder) => update({ description, sortOrder })}
        error={
          isOrderValid
            ? undefined
            : Number(sortOrder) > MAX_MANUAL_ORDER
              ? "정렬 순서가 너무 큽니다. 1부터 작은 번호로 다시 정해 주세요."
              : "1 이상의 숫자로 입력해 주세요."
        }
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outlined"
          disabled={isBusy || !isChanged || !isOrderValid}
          onClick={() => onSave(photo.photoId, description, Number(sortOrder))}
        >
          설명·순서 저장
        </Button>
        {draft ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={isBusy}
            onClick={() => onDraft(photo.photoId, undefined)}
          >
            사진 수정 취소
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => onDelete(photo.photoId)}>
          사진 삭제
        </Button>
      </div>
    </li>
  );
}
