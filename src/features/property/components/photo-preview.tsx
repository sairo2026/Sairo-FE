"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { fetchProperty } from "../api/property.api";
import { propertyKeys } from "../hooks/property-queries";

type PhotoPreviewProps = {
  url: string;
  alt: string;
  saved?: { propertyId: number; photoId: number };
  large?: boolean;
};

export function PhotoPreview(props: PhotoPreviewProps) {
  return <Preview key={props.url} {...props} />;
}

function Preview({ url, alt, saved, large }: PhotoPreviewProps) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState({ url, attempt: 0 });
  const [status, setStatus] = useState<"ready" | "refreshing" | "failed">("ready");
  const refreshing = useRef(false);

  async function refresh(manual: boolean) {
    if (refreshing.current) return;
    if (!saved || (!manual && source.attempt > 0)) {
      setStatus("failed");
      return;
    }
    refreshing.current = true;
    setStatus("refreshing");
    try {
      // 여러 사진이 한꺼번에 만료돼도 조회를 공유한다. 편집 중인 매물의 버전은 바꾸지 않는다.
      const photos = await client.fetchQuery({
        queryKey: [...propertyKeys.detail(saved.propertyId), "photo-urls"],
        queryFn: async () => (await fetchProperty(saved.propertyId)).photos,
        staleTime: manual ? 0 : 10000,
        gcTime: 15000,
        retry: false,
      });
      const next = photos.find((photo) => photo.photoId === saved.photoId);
      if (!next?.url) {
        setStatus("failed");
        return;
      }
      setSource({ url: next.url, attempt: source.attempt + 1 });
      setStatus("ready");
    } catch {
      setStatus("failed");
    } finally {
      refreshing.current = false;
    }
  }

  function image(expanded: boolean) {
    if (status === "refreshing") return <p role="status">사진을 다시 불러오는 중입니다.</p>;
    if (status === "failed")
      return (
        <div className="flex flex-col gap-2 text-caption text-ink-2">
          <p role="alert">
            {saved
              ? "사진을 불러오지 못했습니다. 연결과 사진 등록 상태를 확인해 주세요."
              : "미리보기를 열 수 없습니다. 사진 파일을 확인해 주세요."}
          </p>
          {saved ? (
            <Button size="sm" variant="outlined" onClick={() => void refresh(true)}>
              사진 다시 불러오기
            </Button>
          ) : null}
        </div>
      );
    const preview = (
      <Image
        key={source.attempt}
        src={source.url}
        alt={alt}
        width={large ? 480 : 320}
        height={large ? 320 : 192}
        loading={expanded ? "eager" : "lazy"}
        unoptimized
        referrerPolicy="no-referrer"
        onError={() => void refresh(false)}
        className={
          expanded
            ? "max-h-[65dvh] w-full object-contain"
            : large
              ? "h-48 w-full rounded-card-flat object-cover"
              : "h-32 w-full rounded-small object-cover"
        }
      />
    );
    return expanded ? (
      preview
    ) : (
      <button
        type="button"
        aria-label={`${alt} 확대`}
        onClick={() => setOpen(true)}
        className="w-full cursor-zoom-in rounded-small focus-visible:outline-2 focus-visible:outline-primary"
      >
        {preview}
      </button>
    );
  }

  return (
    <>
      {image(false)}
      {open ? (
        <Modal
          isOpen
          title="사진 확대"
          size="wide"
          onClose={() => setOpen(false)}
          footer={<Button onClick={() => setOpen(false)}>닫기</Button>}
        >
          {image(true)}
        </Modal>
      ) : null}
    </>
  );
}
