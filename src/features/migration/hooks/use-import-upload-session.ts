"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  subscribeLocalSessionChanges,
  subscribeSessionChanges,
} from "@/shared/session/session-broadcast";

export type ImportUploadSession = ReturnType<typeof useImportUploadSession>;

export function useImportUploadSession() {
  const controllerRef = useRef<AbortController | null>(null);
  const sessionChangedRef = useRef(false);
  const [checkingSession, setCheckingSession] = useState(false);

  useLayoutEffect(() => {
    function abortUpload() {
      controllerRef.current?.abort();
    }
    const onChange: Parameters<typeof subscribeSessionChanges>[0] = ({ scope }) => {
      if (scope !== "member") return;
      sessionChangedRef.current = true;
      abortUpload();
      setCheckingSession(true);
    };
    const unsubscribe = subscribeSessionChanges(onChange);
    const unsubscribeLocal = subscribeLocalSessionChanges(onChange);
    return () => {
      unsubscribeLocal();
      unsubscribe();
      abortUpload();
    };
  }, []);

  function canStartUpload() {
    return !sessionChangedRef.current && controllerRef.current === null;
  }

  function beginUpload() {
    if (!canStartUpload()) return null;
    const controller = new AbortController();
    controllerRef.current = controller;
    return controller.signal;
  }

  function endUpload(signal?: AbortSignal) {
    if (controllerRef.current?.signal === signal) controllerRef.current = null;
  }

  const cancelUpload = useCallback((signal: AbortSignal) => {
    const controller = controllerRef.current;
    if (controller?.signal !== signal) return;
    controllerRef.current = null;
    controller.abort();
  }, []);

  return { canStartUpload, beginUpload, endUpload, cancelUpload, checkingSession };
}
