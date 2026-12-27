"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { subscribeApiAuthEvents } from "@/shared/api/auth-events";
import {
  subscribeLocalSessionChanges,
  subscribeSessionChanges,
  type SessionChange,
} from "@/shared/session/session-broadcast";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { ApiError } from "@/shared/api/api-error";
import { uploadPhoto } from "../api/property.api";
import { describePropertyError } from "../model/messages";

export function uncertainPhotoWrite(error: unknown) {
  return !(error instanceof ApiError) || error.status >= 500 || error.status === 408;
}

type Upload = { file: File; description?: string };

export class PhotoUploadStopped extends Error {
  constructor(
    readonly notice: string,
    readonly uncertain: boolean,
    readonly completed = 0,
  ) {
    super("photo-upload-stopped");
  }
}

export function usePhotoUpload() {
  const active = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<string>();
  const epoch = useRef<number | null>(null);
  useLayoutEffect(() => {
    epoch.current = readTabPrincipalEpoch("member");
    function stop() {
      epoch.current = null;
      active.current?.abort();
    }
    function onSession(change: SessionChange) {
      if (change.scope === "member") stop();
    }
    const unsubscribeLocal = subscribeLocalSessionChanges(onSession);
    const unsubscribeOtherTabs = subscribeSessionChanges(onSession);
    const unsubscribeAuth = subscribeApiAuthEvents(stop);
    return () => {
      stop();
      unsubscribeLocal();
      unsubscribeOtherTabs();
      unsubscribeAuth();
    };
  }, []);

  function isCurrent() {
    return epoch.current !== null && epoch.current === readTabPrincipalEpoch("member");
  }

  function ensureCurrent() {
    if (!isCurrent())
      throw new PhotoUploadStopped(
        "계정이나 권한이 변경되어 전송을 중지했습니다. 사무소와 저장 내역을 확인해 주세요.",
        true,
      );
  }

  async function upload(propertyId: number, items: Upload[]) {
    ensureCurrent();
    if (active.current) throw new PhotoUploadStopped("사진을 전송하고 있습니다.", false);
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    let completed = 0;
    try {
      // 서버가 한 장씩 정렬 순서를 배정한다. 업로드 요청은 자동 재전송하지 않는다.
      for (const item of items) {
        ensureCurrent();
        signal.throwIfAborted();
        setProgress(
          `사진 ${items.length}장 중 ${completed + 1}번째 전송 중 · ${completed}장 저장 확인`,
        );
        const body = new FormData();
        body.append("file", item.file);
        if (item.description?.trim()) body.append("description", item.description.trim());
        await uploadPhoto(propertyId, body, signal);
        ensureCurrent();
        signal.throwIfAborted();
        completed++;
      }
      return completed;
    } catch (error) {
      const uncertain = signal.aborted || uncertainPhotoWrite(error);
      const reason = signal.aborted
        ? "사진 전송을 중단했습니다."
        : uncertain
          ? "사진 전송이 끊겼습니다."
          : describePropertyError(error, "사진을 처리하지 못했습니다.");
      const count =
        items.length > 1
          ? ` ${items.length}장 중 ${completed}장 저장 확인. 나머지 ${items.length - completed - 1}장은 전송하지 않았습니다.`
          : "";
      const check = uncertain
        ? ` ${completed + 1}번째 사진의 저장 여부가 확인되지 않았습니다. 다시 올리기 전에 목록을 확인해 주세요.`
        : "";
      throw new PhotoUploadStopped(reason + count + check, uncertain, completed);
    } finally {
      setProgress(undefined);
      active.current = null;
    }
  }

  return { isCurrent, ensureCurrent, upload, progress, cancel: () => active.current?.abort() };
}
