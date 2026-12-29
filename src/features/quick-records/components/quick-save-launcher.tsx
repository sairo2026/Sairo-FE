"use client";

import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/shared/components/ui/button";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useWorkFeature } from "@/shared/session/work-features";
import { QuickSaveDialog } from "./quick-save-dialog";

/** 모든 업무 화면 상단의 빠른 저장. 서버가 기능을 제공하고 저장할 수 있는 대표·직원에게만 보인다. */
export function QuickSaveLauncher() {
  const { context, role, isReadOnly } = useOfficeAccess();
  const { status } = useWorkFeature("quickRecords");
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  if (
    status !== "on" ||
    (role !== "OWNER" && role !== "AGENT") ||
    context.accessCondition !== "ACTIVE" ||
    isReadOnly
  ) {
    return null;
  }
  return (
    <>
      <Button size="sm" aria-haspopup="dialog" onClick={() => setIsOpen(true)}>
        빠른 저장
      </Button>
      {/* 상단 막대는 겹침 순서가 메뉴보다 낮아 창은 문서 끝에 그린다. */}
      {createPortal(
        <QuickSaveDialog
          key={`${context.officeId}:${role}`}
          isOpen={isOpen}
          isOwner={role === "OWNER"}
          onClose={close}
        />,
        document.body,
      )}
    </>
  );
}
