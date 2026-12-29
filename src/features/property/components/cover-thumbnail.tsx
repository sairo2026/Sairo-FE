"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import type { CoverPhoto } from "../api/cover-photo";
import { fetchProperty } from "../api/property.api";
import { propertyKeys } from "../hooks/property-queries";

const RETRY_AFTER_MS = 3_000;
const RETRY_SPREAD_MS = 2_000;

const BOX_CLASS = "size-14 shrink-0 overflow-hidden rounded-small";

/** 확대해서 볼 사진. 매물이 바뀌어도 누른 순간의 사진을 연다. */
export type CoverTarget = { propertyId: number; photoId: number; name: string };

/**
 * 대표 사진의 작은 그림. 화면에 가까워질 때만 불러오고, 불러오지 못하면 자리표시를 둔다.
 * 대화상자는 표 안에서 열면 가려지므로 누른 사실만 알리고 부모가 연다.
 */
export function CoverThumbnail({
  propertyId,
  name,
  cover,
  onOpen,
}: {
  propertyId: number;
  name: string;
  cover: CoverPhoto | null | undefined;
  onOpen: (target: CoverTarget) => void;
}) {
  if (!cover) {
    return (
      <span
        className={`${BOX_CLASS} flex items-center justify-center border border-dashed border-line bg-surface text-center text-caption leading-tight text-muted`}
      >
        사진
        <br />
        없음
      </span>
    );
  }
  return (
    <button
      type="button"
      aria-label={`${name} 대표 사진 확대`}
      onClick={() => onOpen({ propertyId, photoId: cover.photoId, name })}
      className={`${BOX_CLASS} block cursor-zoom-in border border-line bg-surface focus-visible:outline-2 focus-visible:outline-primary`}
    >
      {cover.thumbnailUrl ? (
        <ThumbnailImage key={cover.thumbnailUrl} url={cover.thumbnailUrl} />
      ) : (
        <PhotoIcon />
      )}
    </button>
  );
}

/** 서버가 작은 그림을 만드는 중이면 잠시 거절할 수 있어 한 번만 다시 불러온다. */
function ThumbnailImage({ url }: { url: string }) {
  const [state, setState] = useState({ attempt: 0, failed: false });
  const isWaiting = state.failed && state.attempt === 0;
  useEffect(() => {
    if (!isWaiting) return;
    // 한 화면의 사진이 같은 순간에 다시 몰리지 않게 조금씩 다르게 기다린다.
    const timer = setTimeout(
      () => setState({ attempt: 1, failed: false }),
      RETRY_AFTER_MS + Math.random() * RETRY_SPREAD_MS,
    );
    return () => clearTimeout(timer);
  }, [isWaiting]);
  if (state.failed) return <PhotoIcon />;
  return (
    <Image
      key={state.attempt}
      src={url}
      alt=""
      width={56}
      height={56}
      loading="lazy"
      unoptimized
      onError={() => setState((current) => ({ ...current, failed: true }))}
      className="size-full object-cover"
    />
  );
}

function PhotoIcon() {
  return (
    <span className="flex size-full items-center justify-center text-muted">
      <svg aria-hidden="true" viewBox="0 0 20 20" width="20" height="20" fill="none">
        <path
          d="M3 5h14v10H3zM3 13l4-4 3 3 2-2 5 4M12.5 8h.01"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

/** 대표 사진 크게 보기. 원본 주소는 짧게만 유효하므로 열 때 매물에서 새로 받는다. */
export function CoverPhotoDialog({
  target,
  onClose,
}: {
  target: CoverTarget;
  onClose: () => void;
}) {
  const { propertyId, photoId, name } = target;
  const [failedUrl, setFailedUrl] = useState<string>();
  const query = useQuery({
    queryKey: [...propertyKeys.detail(propertyId), "photo-urls"],
    queryFn: async () => (await fetchProperty(propertyId)).photos,
    staleTime: 0,
    gcTime: 15_000,
  });
  const url = query.data?.find((photo) => photo.photoId === photoId)?.url;
  const isMissing = query.isSuccess && !query.isFetching && !url;
  const isFailed = !query.isFetching && (query.isError || (url !== undefined && url === failedUrl));
  return (
    <Modal
      isOpen
      title="대표 사진"
      size="wide"
      onClose={onClose}
      footer={<Button onClick={onClose}>닫기</Button>}
    >
      <div className="flex flex-col gap-3">
        <p className="break-words">{name}</p>
        {isMissing ? (
          <p role="alert">사진이 바뀌었거나 삭제되었습니다. 목록을 다시 불러와 주세요.</p>
        ) : isFailed ? (
          <div className="flex flex-col items-start gap-3">
            <p role="alert">
              사진을 불러오지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.
            </p>
            <Button
              size="sm"
              variant="outlined"
              onClick={() => {
                setFailedUrl(undefined);
                void query.refetch();
              }}
            >
              사진 다시 불러오기
            </Button>
          </div>
        ) : url && url !== failedUrl ? (
          <Image
            key={url}
            src={url}
            alt={`${name} 대표 사진`}
            width={960}
            height={640}
            loading="eager"
            unoptimized
            referrerPolicy="no-referrer"
            onError={() => setFailedUrl(url)}
            className="max-h-[60dvh] w-full object-contain"
          />
        ) : (
          <p role="status">사진을 불러오는 중입니다.</p>
        )}
      </div>
    </Modal>
  );
}
