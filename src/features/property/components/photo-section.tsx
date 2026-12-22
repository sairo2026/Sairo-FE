"use client";

import Image from "next/image";
import { UPLOAD_MAX_BYTES } from "@/shared/lib/upload-limit";
import { useId, useState } from "react";
import { Button } from "@/shared/components/ui/button";
import { TextField } from "@/shared/components/ui/text-field";
import { PROPERTY_ENTRY_COPY } from "@/shared/legal/notice-copy";

export const PHOTO_MAX_COUNT = 20;
export const PHOTO_MAX_BYTES = UPLOAD_MAX_BYTES;
const PHOTO_MIME = ["image/jpeg", "image/png", "image/webp"];
const PHOTO_EXTENSION = /\.(jpe?g|png|webp)$/i;

export function validatePhotoFile(file: File, currentCount: number): string | undefined {
  if (currentCount >= PHOTO_MAX_COUNT) return `사진은 ${PHOTO_MAX_COUNT}장까지 올릴 수 있습니다.`;
  const isAllowedType = PHOTO_MIME.includes(file.type) || PHOTO_EXTENSION.test(file.name);
  if (!isAllowedType) return "JPG, PNG, WebP 형식의 사진만 올릴 수 있습니다.";
  if (file.size > PHOTO_MAX_BYTES) return "사진은 한 장에 4MB 이하여야 합니다.";
  return undefined;
}

export type PhotoCard = {
  key: string;
  previewUrl: string | null;
  description: string;
  sortOrder: number;
};

function createPreviewUrl(file: File): string | null {
  return typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null;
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
        <span className="font-normal text-ink-2">JPG, PNG, WebP · 장당 4MB 이하</span>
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
  return (
    <Image
      src={url}
      alt={alt}
      width={320}
      height={192}
      unoptimized
      className="h-32 w-full rounded-small object-cover"
    />
  );
}

/** picker는 업로드 상자와 오류만, list는 올린 사진 목록만 그린다. 기본값 all은 둘 다 그린다. */
export type PhotoPart = "all" | "picker" | "list";

export function QueuedPhotoList({
  photos,
  error,
  onAdd,
  onChange,
  onRemove,
  part = "all",
}: {
  photos: QueuedPhoto[];
  error?: string;
  onAdd: (files: File[]) => void;
  onChange: (key: string, description: string) => void;
  onRemove: (key: string) => void;
  part?: PhotoPart;
}) {
  return (
    <div className="flex flex-col gap-4">
      {part !== "list" ? <PhotoPicker count={photos.length} onPick={onAdd} /> : null}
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
                maxLength={100}
                onValueChange={(value) => onChange(photo.key, value)}
              />
              <Button variant="ghost" size="sm" onClick={() => onRemove(photo.key)}>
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
  photoId: number;
  url: string;
  description: string | null;
  sortOrder: number;
};

export function SavedPhotoList({
  photos,
  error,
  isBusy,
  onAdd,
  onSave,
  onDelete,
  part = "all",
}: {
  photos: SavedPhoto[];
  error?: string;
  isBusy: boolean;
  onAdd: (files: File[]) => void;
  onSave: (photoId: number, description: string, sortOrder: number) => void;
  onDelete: (photoId: number) => void;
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
      {part === "picker" ? null : photos.length === 0 ? (
        <p className="text-caption text-ink-2">등록된 사진이 없습니다.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[1200px]:grid-cols-1">
          {photos.map((photo) => (
            <SavedPhotoItem
              key={`${photo.photoId}-${photo.description ?? ""}-${photo.sortOrder}`}
              photo={photo}
              isBusy={isBusy}
              onSave={onSave}
              onDelete={onDelete}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function SavedPhotoItem({
  photo,
  isBusy,
  onSave,
  onDelete,
}: {
  photo: SavedPhoto;
  isBusy: boolean;
  onSave: (photoId: number, description: string, sortOrder: number) => void;
  onDelete: (photoId: number) => void;
}) {
  const [description, setDescription] = useState(photo.description ?? "");
  const [sortOrder, setSortOrder] = useState(String(photo.sortOrder));
  const isChanged =
    description !== (photo.description ?? "") || sortOrder !== String(photo.sortOrder);
  const isOrderValid = /^\d+$/.test(sortOrder) && Number(sortOrder) > 0;
  return (
    <li className="flex flex-col gap-2 rounded-card-flat border border-line p-3">
      <Thumb url={photo.url} alt={photo.description ?? `매물 사진 ${photo.sortOrder}`} />
      <TextField
        label="사진 설명"
        value={description}
        maxLength={100}
        onValueChange={setDescription}
      />
      <TextField
        label="정렬 순서"
        kind="number"
        value={sortOrder}
        onValueChange={setSortOrder}
        error={isOrderValid ? undefined : "1 이상의 숫자로 입력해 주세요."}
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outlined"
          disabled={!isChanged || !isOrderValid}
          isLoading={isBusy}
          onClick={() => onSave(photo.photoId, description, Number(sortOrder))}
        >
          설명·순서 저장
        </Button>
        <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => onDelete(photo.photoId)}>
          사진 삭제
        </Button>
      </div>
    </li>
  );
}
