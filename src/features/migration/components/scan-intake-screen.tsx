"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/shared/api/client";
import { useCustomerIntake } from "@/shared/components/feedback/launch-availability";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button, ButtonLink } from "@/shared/components/ui/button";
import { PageHeader } from "@/shared/components/ui/page-header";
import { UPLOAD_MAX_LABEL } from "@/shared/lib/upload-limit";
import { DataMigrationUploadNotice } from "@/shared/legal/data-rights-notices";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { ImportUploadAccessError, uploadImportFile } from "../api/migration.api";
import { migrationKeys, useImportBatches } from "../hooks/migration-queries";
import {
  useImportUploadSession,
  type ImportUploadSession,
} from "../hooks/use-import-upload-session";
import {
  findMissingPageNumbers,
  inspectScanFile,
  isSupportedScanFile,
  matchOcrPages,
  parseOcrJsonl,
  parseOcrRegions,
  reviewedCustomerBatchCsv,
  reviewedCustomerRow,
  reviewedPropertyBatchCsv,
  reviewedPropertyRow,
  ScanReviewError,
  validateScanFiles,
} from "../model/scan-intake";
import type {
  OcrPage,
  OcrRegionReview,
  ReviewedCustomer,
  ReviewedProperty,
  ScanItem,
} from "../model/scan-intake";
import { describeMigrationError, remainingRuns } from "../model/messages";
import { IMPORT_MAX_FILE_BYTES, IMPORT_UPLOAD_RECEIPT_WINDOW_MS } from "../model/labels";
import { ScanSourcePreview } from "./scan-source-preview";

type ScanTarget = "PROPERTY" | "CUSTOMER";
type ReviewFields = ReviewedProperty & ReviewedCustomer;

const EMPTY_REVIEW: ReviewFields = {
  name: "",
  address: "",
  addressDetail: "",
  customerNumber: "",
  phone: "",
  email: "",
};
const REVIEW_PAGE_SIZE = 25;
const REGION_REVIEW_MAX_BYTES = 1024 * 1024;

type ConfirmedRow = { row: ReviewFields; key: string; sourceLabel: string };
type ScanUploadAttempt = { file: File; targetType: ScanTarget; key: string; expiresAt: number };

const REVIEW_FIELDS = {
  PROPERTY: [
    { name: "name", label: "매물명", required: true, maxLength: 100, type: "text" },
    { name: "address", label: "기본주소", required: true, maxLength: 255, type: "text" },
    { name: "addressDetail", label: "상세주소", required: false, maxLength: 255, type: "text" },
  ],
  CUSTOMER: [
    { name: "name", label: "고객명", required: true, maxLength: 100, type: "text" },
    {
      name: "customerNumber",
      label: "기존 고객번호",
      required: false,
      maxLength: 200,
      type: "text",
    },
    { name: "phone", label: "연락처", required: false, maxLength: 30, type: "tel" },
    { name: "email", label: "이메일", required: false, maxLength: 254, type: "email" },
  ],
} as const;

function stateLabel(state: ScanItem["state"]): string {
  switch (state) {
    case "QUEUED":
      return "대기";
    case "CHECKING":
      return "확인 중";
    case "READY":
      return "로컬 확인 완료";
    case "REVIEW_REQUIRED":
      return "확인 필요";
    case "UNREADABLE":
      return "열기 실패";
  }
}

function reviewPriority(page: OcrPage): number {
  if (page.state === "UNREADABLE" || page.state === "OCR_FAILED") return 0;
  if (page.flags.length || page.state === "REVIEW_REQUIRED") return 1;
  return 2;
}

function reviewKey(page: OcrPage): string {
  return `${page.document_digest}:${page.number}:${page.name}`;
}

export function ScanIntakeScreen() {
  const { context, role, isReadOnly } = useOfficeAccess();
  if (role !== "OWNER") return <ErrorScreen kind="forbidden" />;
  return <ScanWorkspace key={`${context.officeId}:${isReadOnly}`} isReadOnly={isReadOnly} />;
}

function ScanWorkspace({ isReadOnly }: { isReadOnly: boolean }) {
  const session = useImportUploadSession();
  if (session.checkingSession) {
    return <PageSkeleton label="변경된 세션의 자료 가져오기 권한을 확인하는 중입니다." />;
  }
  return <ScanReview isReadOnly={isReadOnly} session={session} />;
}

function ScanReview({
  isReadOnly,
  session,
}: {
  isReadOnly: boolean;
  session: ImportUploadSession;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const intake = useCustomerIntake();
  const batches = useImportBatches();
  const remaining = batches.data ? remainingRuns(batches.data) : null;
  const quotaOut = remaining !== null && remaining <= 0;
  const folderInput = useRef<HTMLInputElement>(null);
  const pauseRef = useRef(false);
  const runningBatchRef = useRef<number | null>(null);
  const batchRef = useRef(0);
  const ocrLoadRef = useRef(0);
  const cursorRef = useRef(0);
  const entriesRef = useRef<ScanItem[]>([]);
  const { canStartUpload, beginUpload, endUpload } = session;
  const uploadAttempt = useRef<ScanUploadAttempt | null>(null);
  const uploadPhaseRef = useRef<"idle" | "pending" | "succeeded" | "uncertain">("idle");
  const [items, setItems] = useState<ScanItem[]>([]);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pages, setPages] = useState<OcrPage[]>([]);
  const [activePage, setActivePage] = useState<OcrPage | null>(null);
  const [preview, setPreview] = useState<{ page: OcrPage; url: string } | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [regionReviews, setRegionReviews] = useState<Record<string, OcrRegionReview[]>>({});
  const [selectedRegion, setSelectedRegion] = useState(0);
  const [regionError, setRegionError] = useState<string | null>(null);
  const [excludedCount, setExcludedCount] = useState(0);
  const [targetType, setTargetType] = useState<ScanTarget>("PROPERTY");
  const [draft, setDraft] = useState(EMPTY_REVIEW);
  const [sourceConfirmed, setSourceConfirmed] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmedRows, setConfirmedRows] = useState<ConfirmedRow[]>([]);
  const [reviewOffset, setReviewOffset] = useState(0);
  const [confirmedOffset, setConfirmedOffset] = useState(0);
  const [batchChecked, setBatchChecked] = useState(false);
  const [uploadUncertain, setUploadUncertain] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>();

  const upload = useMutation({
    gcTime: 0,
    mutationFn: (request: Parameters<typeof uploadImportFile>[0]) =>
      uploadImportFile(request, (loaded, total) => {
        if (!request.signal?.aborted) {
          setUploadProgress(loaded >= total ? 100 : Math.floor((loaded / total) * 100));
        }
      }),
    onSuccess: async (batch, request) => {
      if (request.signal?.aborted) return;
      uploadPhaseRef.current = "succeeded";
      uploadAttempt.current = null;
      queryClient.setQueryData(migrationKeys.sheets(batch.batchId), batch);
      await queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
      if (!request.signal?.aborted) router.push(`/import/${batch.batchId}`);
    },
    onError: (caught, request) => {
      if (request.signal?.aborted) return;
      if (
        !(caught instanceof ImportUploadAccessError) &&
        (!(caught instanceof ApiError) || caught.status === 408 || caught.status >= 500)
      ) {
        uploadPhaseRef.current = "uncertain";
        setUploadUncertain(true);
        setUploadError(
          "서버 접수 결과를 확인하지 못했습니다. 같은 접수 결과를 다시 확인하거나 가져오기 이력을 확인해 주세요.",
        );
        void queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
        return;
      }
      if (uploadUncertain) {
        uploadPhaseRef.current = "uncertain";
        setUploadError(
          describeMigrationError(
            caught,
            "같은 접수 결과를 확인하지 못했습니다. 가져오기 이력을 확인해 주세요.",
          ),
        );
        return;
      }
      uploadPhaseRef.current = "idle";
      uploadAttempt.current = null;
      setUploadUncertain(false);
      setUploadError(describeMigrationError(caught, "검수한 정형 결과를 올리지 못했습니다."));
    },
    onSettled: (_batch, _error, request) => endUpload(request.signal),
  });

  useEffect(() => {
    return () => {
      batchRef.current += 1;
      ocrLoadRef.current += 1;
      entriesRef.current = [];
    };
  }, []);

  useEffect(() => {
    folderInput.current?.setAttribute("webkitdirectory", "");
    folderInput.current?.setAttribute("directory", "");
  }, []);

  useEffect(() => {
    if (!activePage) return;
    const file = entriesRef.current.find(
      (item) => item.name === activePage.name && item.digest === activePage.document_digest,
    )?.file;
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview({ page: activePage, url });
    return () => URL.revokeObjectURL(url);
  }, [activePage]);

  function updateItem(id: string, change: Partial<ScanItem>) {
    const next = entriesRef.current.map((item) => (item.id === id ? { ...item, ...change } : item));
    entriesRef.current = next;
    setItems(next);
  }

  async function run(batch: number) {
    if (runningBatchRef.current === batch) return;
    runningBatchRef.current = batch;
    async function worker() {
      while (batchRef.current === batch && !pauseRef.current) {
        const index = cursorRef.current++;
        const item = entriesRef.current[index];
        if (!item) return;
        updateItem(item.id, { state: "CHECKING" });
        let result: Awaited<ReturnType<typeof inspectScanFile>>;
        try {
          result = await inspectScanFile(item.file);
        } catch {
          if (batchRef.current === batch) {
            updateItem(item.id, {
              state: "UNREADABLE",
              issues: [
                ...item.issues,
                typeof crypto === "undefined" || !crypto.subtle
                  ? "SHA-256 계산을 지원하지 않는 환경입니다. HTTPS 또는 localhost에서 열어 주세요."
                  : "파일을 읽지 못했습니다. 다시 선택해 주세요.",
              ],
            });
          }
          continue;
        }
        if (batchRef.current !== batch) return;
        const duplicate =
          result.digest &&
          entriesRef.current.some(
            (other) => other.id !== item.id && other.digest === result.digest,
          );
        const issues = [
          ...item.issues,
          ...result.issues,
          ...(duplicate ? ["같은 내용의 파일이 이미 선택되었습니다."] : []),
        ];
        updateItem(item.id, {
          ...result,
          issues,
          state: result.pages === null ? "UNREADABLE" : issues.length ? "REVIEW_REQUIRED" : "READY",
        });
      }
    }
    try {
      await Promise.all([worker(), worker(), worker()]);
    } finally {
      if (runningBatchRef.current === batch) {
        runningBatchRef.current = null;
        if (
          !pauseRef.current &&
          batchRef.current === batch &&
          cursorRef.current < entriesRef.current.length
        ) {
          void run(batch);
        }
      }
    }
  }

  function selectFiles(fileList: FileList | null, source: "files" | "folder") {
    if (uploadPhaseRef.current !== "idle" || upload.isPending) return;
    const selected = Array.from(fileList ?? []);
    if (isReadOnly || !selected.length) return;
    const files = source === "folder" ? selected.filter(isSupportedScanFile) : selected;
    const validation = validateScanFiles(files);
    if (validation) {
      setError(validation);
      return;
    }
    if (
      confirmedRows.length &&
      !window.confirm("원본을 바꾸면 확인한 행이 없어집니다. 계속할까요?")
    )
      return;
    setError(null);
    setExcludedCount(source === "folder" ? selected.length - files.length : 0);
    uploadPhaseRef.current = "idle";
    batchRef.current += 1;
    ocrLoadRef.current += 1;
    pauseRef.current = false;
    setPaused(false);
    cursorRef.current = 0;
    setPages([]);
    setReviewOffset(0);
    setConfirmedRows([]);
    setConfirmedOffset(0);
    setBatchChecked(false);
    setActivePage(null);
    setReviewNotes({});
    setRegionReviews({});
    setRegionError(null);
    upload.reset();
    setDraft(EMPTY_REVIEW);
    setSourceConfirmed(false);
    setUploadError(null);
    const missing = findMissingPageNumbers(files.map((file) => file.name));
    const nameCounts = new Map<string, number>();
    files.forEach((file) => nameCounts.set(file.name, (nameCounts.get(file.name) ?? 0) + 1));
    const next = files.map((file, index) => ({
      id: `${batchRef.current}-${index}`,
      file,
      name: file.name,
      displayName: file.webkitRelativePath || file.name,
      size: file.size,
      state: "QUEUED" as const,
      pages: null,
      digest: null,
      issues: [
        ...(index === 0 && missing.length
          ? [`파일명 기준 빠진 쪽 번호: ${missing.join(", ")}`]
          : []),
        ...((nameCounts.get(file.name) ?? 0) > 1
          ? ["같은 파일명이 여러 개입니다. 원본 경로와 SHA를 확인해 주세요."]
          : []),
      ],
    }));
    entriesRef.current = next;
    setItems(next);
    void run(batchRef.current);
  }

  function togglePause() {
    if (paused) {
      pauseRef.current = false;
      setPaused(false);
      void run(batchRef.current);
    } else {
      pauseRef.current = true;
      setPaused(true);
    }
  }

  async function selectOcrResult(file: File | undefined) {
    if (!file || isReadOnly || uploadPhaseRef.current !== "idle" || upload.isPending) return;
    if (
      confirmedRows.length &&
      !window.confirm("인식 결과를 바꾸면 확인한 행이 없어집니다. 계속할까요?")
    )
      return;
    const request = ++ocrLoadRef.current;
    try {
      if (file.size > 10 * 1024 * 1024)
        throw new Error("검수 결과는 10MiB 이하로 나누어 선택해 주세요.");
      const content = await file.text();
      if (request !== ocrLoadRef.current || uploadPhaseRef.current !== "idle") return;
      const parsed = parseOcrJsonl(content);
      const matched = matchOcrPages(parsed, entriesRef.current);
      if (!matched.length) {
        setError(
          "원본과 대조할 수 있는 페이지가 없습니다. 파일, 쪽 번호, 중복 여부를 확인해 주세요.",
        );
        return;
      }
      matched.sort(
        (a, b) =>
          reviewPriority(a) - reviewPriority(b) ||
          a.name.localeCompare(b.name) ||
          a.number - b.number,
      );
      setPages(matched);
      setReviewOffset(0);
      setConfirmedRows([]);
      setConfirmedOffset(0);
      setBatchChecked(false);
      setActivePage(matched[0] ?? null);
      setReviewNotes({});
      setRegionReviews({});
      setRegionError(null);
      setDraft(EMPTY_REVIEW);
      setSourceConfirmed(false);
      setUploadError(null);
      setError(
        parsed.length === matched.length
          ? null
          : `${parsed.length - matched.length}개 결과를 제외했습니다. 원본 정보와 쪽 번호가 일치하는지, 같은 페이지의 결과가 중복됐는지 확인해 주세요.`,
      );
    } catch {
      if (request !== ocrLoadRef.current) return;
      setError("검수 결과를 열 수 없습니다. JSONL 형식과 페이지 정보를 확인해 주세요.");
    }
  }

  async function selectRegionReview(file: File | undefined) {
    if (!file || !activePage || isReadOnly || uploadPhaseRef.current !== "idle") return;
    const page = activePage;
    const request = ++ocrLoadRef.current;
    setRegionError(null);
    try {
      if (file.size > REGION_REVIEW_MAX_BYTES) {
        throw new ScanReviewError("영역 재인식 결과는 1MiB 이하의 JSONL 파일만 열 수 있습니다.");
      }
      const text = await file.text();
      if (request !== ocrLoadRef.current || uploadPhaseRef.current !== "idle") return;
      const reviews = parseOcrRegions(text, page);
      setRegionReviews((current) => ({ ...current, [reviewKey(page)]: reviews }));
      setSelectedRegion(0);
      setSourceConfirmed(false);
    } catch (error) {
      if (request === ocrLoadRef.current && uploadPhaseRef.current === "idle") {
        setRegionError(
          error instanceof ScanReviewError
            ? error.displayMessage
            : "영역 재인식 결과를 열 수 없습니다.",
        );
      }
    }
  }

  function changeTarget(next: ScanTarget) {
    if (
      next === targetType ||
      confirmedRows.length ||
      isReadOnly ||
      uploadPhaseRef.current !== "idle"
    )
      return;
    if (
      Object.values(draft).some(Boolean) &&
      !window.confirm("자료 종류를 바꾸면 입력 중인 값이 지워집니다. 계속할까요?")
    )
      return;
    setTargetType(next);
    setDraft(EMPTY_REVIEW);
    setSourceConfirmed(false);
    setUploadError(null);
  }

  function addReviewedRow() {
    setUploadError(null);
    if (!activePage || !sourceConfirmed || isReadOnly || uploadPhaseRef.current !== "idle") return;
    const source = entriesRef.current.find(
      (item) => item.name === activePage.name && item.digest === activePage.document_digest,
    );
    if (!source || (source.state !== "READY" && source.state !== "REVIEW_REQUIRED")) {
      setUploadError("확인 가능한 원본과 SHA-256이 일치하지 않습니다.");
      return;
    }
    try {
      const key =
        targetType === "PROPERTY" ? reviewedPropertyRow(draft) : reviewedCustomerRow(draft);
      if (confirmedRows.some((item) => item.key === key)) {
        setUploadError("같은 값으로 확인한 행이 있습니다. 기존 행을 확인해 주세요.");
        return;
      }
      const sourceLabel = `${activePage.name} · ${activePage.number}쪽`;
      ocrLoadRef.current += 1;
      setConfirmedRows((rows) =>
        rows.some((item) => item.key === key) ? rows : [...rows, { row: draft, key, sourceLabel }],
      );
      setConfirmedOffset(REVIEW_PAGE_SIZE * Math.floor(confirmedRows.length / REVIEW_PAGE_SIZE));
      setDraft(EMPTY_REVIEW);
      setSourceConfirmed(false);
      setBatchChecked(false);
    } catch (error) {
      setUploadError(
        error instanceof ScanReviewError
          ? error.displayMessage
          : "확인한 행을 추가하지 못했습니다.",
      );
    }
  }

  function sendUpload(attempt: ScanUploadAttempt) {
    if (Date.now() >= attempt.expiresAt) {
      setUploadError(
        "같은 접수를 확인할 수 있는 24시간이 지났습니다. 가져오기 이력을 확인해 주세요.",
      );
      return;
    }
    const signal = beginUpload();
    if (!signal) return;
    uploadPhaseRef.current = "pending";
    setUploadProgress(undefined);
    upload.mutate({
      file: attempt.file,
      targetType: attempt.targetType,
      signal,
      idempotencyKey: attempt.key,
    });
  }

  function uploadReviewedBatch() {
    if (isReadOnly || !intake.allowed || !canStartUpload()) return;
    if (uploadPhaseRef.current === "uncertain" && uploadAttempt.current) {
      setUploadError(null);
      sendUpload(uploadAttempt.current);
      return;
    }
    if (
      !batchChecked ||
      !confirmedRows.length ||
      !batches.data ||
      quotaOut ||
      uploadPhaseRef.current !== "idle"
    )
      return;
    setUploadError(null);
    try {
      if (typeof crypto.randomUUID !== "function") {
        setUploadError("파일을 올리려면 보안 연결을 지원하는 브라우저로 다시 열어 주세요.");
        return;
      }
      const rows = confirmedRows.map(({ row }) => row);
      const csv =
        targetType === "PROPERTY" ? reviewedPropertyBatchCsv(rows) : reviewedCustomerBatchCsv(rows);
      const file = new File(
        [csv],
        targetType === "PROPERTY"
          ? "scanned-property-reviewed.csv"
          : "scanned-customer-reviewed.csv",
        {
          type: "text/csv;charset=utf-8",
        },
      );
      if (file.size > IMPORT_MAX_FILE_BYTES) {
        setUploadError(
          `검수한 CSV 파일이 ${UPLOAD_MAX_LABEL}를 넘었습니다. 묶음을 나누어 올려 주세요.`,
        );
        return;
      }
      const attempt = {
        file,
        targetType,
        key: crypto.randomUUID(),
        expiresAt: Date.now() + IMPORT_UPLOAD_RECEIPT_WINDOW_MS,
      };
      uploadAttempt.current = attempt;
      sendUpload(attempt);
    } catch (error) {
      setUploadError(
        error instanceof ScanReviewError
          ? error.displayMessage
          : "확인한 자료의 파일을 준비하지 못했습니다.",
      );
    }
  }

  function goToReviewPage(index: number) {
    const page = pages[index];
    if (!page || page === activePage || uploadPhaseRef.current !== "idle") return;
    if (
      Object.values(draft).some(Boolean) &&
      !window.confirm("작성 중인 값을 목록에 추가하지 않고 다른 원본으로 이동할까요?")
    )
      return;
    setActivePage(page);
    ocrLoadRef.current += 1;
    setReviewOffset(REVIEW_PAGE_SIZE * Math.floor(index / REVIEW_PAGE_SIZE));
    setDraft(EMPTY_REVIEW);
    setSourceConfirmed(false);
    setUploadError(null);
    setRegionError(null);
    setSelectedRegion(0);
  }

  const checked = items.filter(
    (item) => item.state !== "QUEUED" && item.state !== "CHECKING",
  ).length;
  const pageKey = activePage ? reviewKey(activePage) : "";
  const pageRegions = regionReviews[pageKey] ?? [];
  const regionReview = pageRegions[selectedRegion];
  const activeIndex = activePage ? pages.indexOf(activePage) : -1;
  const confirmedStart = Math.min(
    confirmedOffset,
    REVIEW_PAGE_SIZE * Math.floor(Math.max(0, confirmedRows.length - 1) / REVIEW_PAGE_SIZE),
  );
  const targetLabel = targetType === "PROPERTY" ? "매물" : "고객";
  const reviewLocked = isReadOnly || upload.isPending || upload.isSuccess || uploadUncertain;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="종이 장부 자료 준비"
        description="스캔 원본을 이 기기에서 대조하고 직접 확정한 정형 필드만 기존 가져오기로 연결합니다."
      />
      <DataMigrationUploadNotice isUnlimited={batches.data?.monthlyLimitUnlimited === true} />
      <div
        role="status"
        className="rounded-control border border-line bg-primary-soft p-4 text-body text-ink"
      >
        원본과 OCR 결과·메모는 이 탭에서 대조하며 새로고침하면 사라집니다. 검수자가 확정한 매물 또는
        고객 필드만 정형 CSV로 올리고 기존 가져오기에서 매핑과 미리보기를 진행합니다.
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <ButtonLink href="/import" variant="outlined" size="action">
          표 파일 가져오기로 돌아가기
        </ButtonLink>
        <span className="text-caption text-ink-2">
          기존 엑셀·CSV·정당한 내보내기 파일을 먼저 사용하세요.
        </span>
      </div>
      <section
        aria-labelledby="scan-select-title"
        className="rounded-control border border-line bg-white p-5"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          selectFiles(event.dataTransfer.files, "files");
        }}
      >
        <h2 id="scan-select-title" className="text-h3 font-semibold text-ink">
          스캔 결과 선택
        </h2>
        <p className="mt-2 text-body text-ink-2">
          자동급지·북스캐너·거치 촬영 결과의 PDF 또는 이미지를 여러 개 선택할 수 있습니다. 폴더는
          누른 뒤 직접 선택할 때만 읽습니다. 파일을 이 영역에 놓을 수도 있습니다. 촬영 입력은 카메라
          선택을 제공하는 휴대폰 브라우저에서 사용할 수 있습니다.
        </p>
        <div className="mt-4 flex flex-wrap gap-4">
          <label className="flex flex-col gap-1 text-caption font-semibold text-ink">
            파일 여러 개 선택
            <input
              data-testid="scan-files"
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp"
              disabled={isReadOnly || upload.isPending || uploadUncertain}
              onChange={(event) => {
                selectFiles(event.target.files, "files");
                event.currentTarget.value = "";
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-caption font-semibold text-ink">
            장부 사진 촬영 또는 이미지 선택
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              capture="environment"
              disabled={isReadOnly || upload.isPending || uploadUncertain}
              onChange={(event) => {
                selectFiles(event.target.files, "files");
                event.currentTarget.value = "";
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-caption font-semibold text-ink">
            폴더 직접 선택
            <input
              data-testid="scan-folder"
              ref={folderInput}
              type="file"
              multiple
              disabled={isReadOnly || upload.isPending || uploadUncertain}
              onChange={(event) => {
                selectFiles(event.target.files, "folder");
                event.currentTarget.value = "";
              }}
            />
          </label>
        </div>
        <p className="mt-3 text-caption text-ink-2">
          한 묶음 최대 100개·500MiB, 파일당 80MiB. 백그라운드 폴더 감시는 사용하지 않습니다.
        </p>
      </section>
      {excludedCount > 0 ? (
        <p role="status" className="text-caption text-ink-2">
          선택한 폴더에서 지원하지 않는 파일 {excludedCount}개를 건너뛰었습니다.
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-control border border-status-error bg-status-error-bg p-3 text-body text-ink"
        >
          {error}
        </p>
      ) : null}
      {items.length ? (
        <section
          aria-labelledby="scan-queue-title"
          className="rounded-control border border-line bg-white p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="scan-queue-title" className="text-h3 font-semibold text-ink">
              로컬 확인 대기열
            </h2>
            <Button
              variant="outlined"
              size="action"
              onClick={togglePause}
              disabled={checked === items.length}
            >
              {paused ? "이어하기" : "일시중지"}
            </Button>
          </div>
          <p role="status" className="mt-2 text-body text-ink-2">
            {checked}/{items.length}개 파일 확인 완료 · 병렬 3개 · 원본·OCR 서버 전송 0개
          </p>
          <progress
            className="mt-3 w-full"
            max={items.length}
            value={checked}
            aria-label="로컬 파일 확인 진행률"
          />
          <ul className="mt-4 divide-y divide-line">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-start justify-between gap-3 py-3 text-body"
              >
                <div className="min-w-0">
                  <strong className="break-all text-ink">{item.displayName}</strong>
                  <p className="text-caption text-ink-2">
                    {item.pages === null ? "쪽수 확인 전" : `${item.pages}쪽`} ·{" "}
                    {(item.size / 1048576).toFixed(1)}MiB
                  </p>
                  {item.issues.map((issue) => (
                    <p key={issue} className="text-caption text-ink-2">
                      확인 필요: {issue}
                    </p>
                  ))}
                </div>
                <span className="rounded-full bg-primary-soft px-3 py-1 text-caption text-primary">
                  {stateLabel(item.state)}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-caption text-ink-2">
            PDF 내부의 흐림·누락은 아직 자동 판정하지 않습니다. 파일명 연속번호와 동일 파일 SHA만
            검사합니다.
          </p>
        </section>
      ) : null}
      <section
        aria-labelledby="scan-review-title"
        className="rounded-control border border-line bg-white p-5"
      >
        <h2 id="scan-review-title" className="text-h3 font-semibold text-ink">
          원본 대조·집중 검수
        </h2>
        <p className="mt-2 text-body text-ink-2">
          이 기기에서 실행한 OCR의 JSONL 결과를 선택하면 원본 SHA와 이름을 확인한 페이지부터
          표시합니다. 중요한 필드는 원본과 직접 대조해 입력해 주세요.
        </p>
        <label className="mt-4 flex flex-col gap-1 text-caption font-semibold text-ink">
          로컬 OCR 결과 JSONL 선택
          <input
            data-testid="ocr-result"
            type="file"
            accept=".jsonl"
            disabled={isReadOnly || upload.isPending || uploadUncertain || checked !== items.length}
            onChange={(event) => {
              void selectOcrResult(event.target.files?.[0]);
              event.currentTarget.value = "";
            }}
          />
        </label>
        {pages.length ? (
          <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(180px,240px)_minmax(0,1fr)]">
            <div
              className="max-h-[540px] overflow-y-auto rounded-control border border-line"
              aria-label="검수 페이지"
            >
              {pages.slice(reviewOffset, reviewOffset + REVIEW_PAGE_SIZE).map((page, index) => {
                const key = reviewKey(page);
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={upload.isPending || uploadUncertain}
                    aria-current={pageKey === key ? "step" : undefined}
                    onClick={() => goToReviewPage(reviewOffset + index)}
                    className={`block w-full border-b border-line px-3 py-3 text-left text-caption ${pageKey === key ? "bg-primary-soft text-primary" : "text-ink hover:bg-board"}`}
                  >
                    <strong className="block break-all">
                      {page.name} · {page.number}쪽
                    </strong>
                    <span>
                      {page.state}
                      {page.flags.length ? ` · ${page.flags.join(", ")}` : ""}
                    </span>
                  </button>
                );
              })}
              {pages.length > REVIEW_PAGE_SIZE ? (
                <div className="flex flex-wrap items-center gap-2 p-3 text-caption">
                  <Button
                    variant="outlined"
                    size="sm"
                    disabled={reviewOffset === 0}
                    onClick={() => setReviewOffset((offset) => offset - REVIEW_PAGE_SIZE)}
                  >
                    이전 검수 목록
                  </Button>
                  <span>
                    {reviewOffset + 1}–{Math.min(reviewOffset + REVIEW_PAGE_SIZE, pages.length)} /{" "}
                    {pages.length}
                  </span>
                  <Button
                    variant="outlined"
                    size="sm"
                    disabled={reviewOffset + REVIEW_PAGE_SIZE >= pages.length}
                    onClick={() => setReviewOffset((offset) => offset + REVIEW_PAGE_SIZE)}
                  >
                    다음 검수 목록
                  </Button>
                </div>
              ) : null}
            </div>
            {activePage ? (
              <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <div
                  className="flex flex-wrap items-center gap-2 xl:col-span-2"
                  role="group"
                  aria-label="원본 페이지 이동"
                >
                  <Button
                    variant="outlined"
                    size="sm"
                    disabled={activeIndex <= 0 || upload.isPending || uploadUncertain}
                    onClick={() => goToReviewPage(activeIndex - 1)}
                  >
                    이전 원본 페이지
                  </Button>
                  <Button
                    variant="outlined"
                    size="sm"
                    disabled={
                      activeIndex + 1 >= pages.length || upload.isPending || uploadUncertain
                    }
                    onClick={() => goToReviewPage(activeIndex + 1)}
                  >
                    다음 원본 페이지
                  </Button>
                  <span role="status" className="text-caption text-ink-2">
                    {activeIndex + 1} / {pages.length}
                  </span>
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold text-ink">원본</h3>
                  <ScanSourcePreview
                    key={pageKey}
                    url={preview?.page === activePage ? preview.url : null}
                    name={activePage.name}
                    page={activePage.number}
                    region={regionReview?.region}
                  />
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold text-ink">
                    인식 결과 · {activePage.engine ?? "엔진 정보 없음"}
                  </h3>
                  <pre className="mt-2 max-h-[300px] overflow-auto whitespace-pre-wrap rounded-control border border-line bg-board p-3 text-body text-ink">
                    {activePage.text || "인식된 글자가 없습니다."}
                  </pre>
                  <div className="mt-4 space-y-2">
                    <label className="block text-caption font-semibold text-ink">
                      영역 재인식 결과 (JSONL)
                      <input
                        type="file"
                        accept=".jsonl,application/x-ndjson"
                        disabled={reviewLocked}
                        className="mt-1 block max-w-full text-body"
                        onChange={(event) => {
                          void selectRegionReview(event.currentTarget.files?.[0]);
                          event.currentTarget.value = "";
                        }}
                      />
                    </label>
                    <p className="text-caption text-ink-2">
                      로컬 재인식 도구에서 생성한 현재 쪽의 영역 결과를 선택해 주세요.
                    </p>
                    {regionError ? (
                      <p role="alert" className="text-caption text-status-error">
                        {regionError}
                      </p>
                    ) : null}
                    {pageRegions.length > 1 ? (
                      <div
                        className="flex flex-wrap gap-2"
                        role="group"
                        aria-label="재인식 영역 선택"
                      >
                        {pageRegions.map(({ region }, index) => (
                          <Button
                            key={JSON.stringify(region)}
                            variant={index === selectedRegion ? "submit" : "outlined"}
                            aria-pressed={index === selectedRegion}
                            size="sm"
                            disabled={reviewLocked}
                            onClick={() => {
                              setSelectedRegion(index);
                              setSourceConfirmed(false);
                            }}
                          >
                            영역 {index + 1}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                    {regionReview ? (
                      <div className="rounded-control border border-line bg-board p-3">
                        <p className="text-caption text-ink-2">
                          영역 좌표 (px) · 왼쪽 {regionReview.region.x} · 위 {regionReview.region.y}{" "}
                          · 가로 {regionReview.region.width} · 세로 {regionReview.region.height}
                        </p>
                        <p className="mt-1 whitespace-pre-wrap break-words text-body text-ink">
                          {regionReview.text ||
                            "이 영역에서 확인할 수 있는 글자를 찾지 못했습니다."}
                        </p>
                      </div>
                    ) : null}
                  </div>
                  <label className="mt-4 block text-caption font-semibold text-ink">
                    검수 메모 (이 탭에서만 유지)
                    <textarea
                      value={reviewNotes[pageKey] ?? ""}
                      onChange={(event) =>
                        setReviewNotes((current) => ({ ...current, [pageKey]: event.target.value }))
                      }
                      rows={3}
                      className="mt-1 w-full rounded-control border border-line p-3 text-body"
                      placeholder="주소·금액·연락처 등 중요한 내용은 원본을 보며 확인하세요."
                    />
                  </label>
                  <p className="mt-2 text-caption text-ink-2">
                    메모는 저장·승인·DB 이전되지 않습니다.
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
      {activePage ? (
        <section
          aria-labelledby="scan-structured-title"
          className="rounded-control border border-line bg-white p-5"
        >
          <h2 id="scan-structured-title" className="text-h3 font-semibold text-ink">
            {targetLabel} 행 확인 및 일괄 가져오기
          </h2>
          <p className="mt-2 text-body text-ink-2">
            {activePage.name} · {activePage.number}쪽의 원본을 직접 보고 입력해 주세요. OCR 글자는
            자동으로 입력되지 않습니다. 한 페이지에 여러 건이 있으면 각 행을 따로 확인해 주세요.
          </p>
          <fieldset className="mt-4" disabled={reviewLocked || confirmedRows.length > 0}>
            <legend className="text-caption font-semibold text-ink">가져올 자료</legend>
            <div className="mt-2 flex gap-4 text-body text-ink">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="scan-target"
                  checked={targetType === "PROPERTY"}
                  onChange={() => changeTarget("PROPERTY")}
                />
                매물
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="scan-target"
                  checked={targetType === "CUSTOMER"}
                  onChange={() => changeTarget("CUSTOMER")}
                />
                고객
              </label>
            </div>
          </fieldset>
          {targetType === "CUSTOMER" ? (
            <p className="mt-2 text-caption text-ink-2">
              고객번호는 원본에 기록된 번호만 입력해 주세요. 확인한 연락처와 이메일이 없으면 비워
              두세요. 중복 후보는 다음 미리보기에서 확인할 수 있습니다.
            </p>
          ) : null}
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            {REVIEW_FIELDS[targetType].map(({ name, label, required, maxLength, type }) => (
              <label key={name} className="flex flex-col gap-1 text-caption font-semibold text-ink">
                {label}
                {required ? " *" : ""}
                <input
                  type={type}
                  value={draft[name]}
                  maxLength={maxLength}
                  autoComplete="off"
                  disabled={reviewLocked}
                  onChange={(event) => {
                    setDraft((current) => ({ ...current, [name]: event.target.value }));
                    setSourceConfirmed(false);
                  }}
                  className="min-h-11 rounded-control border border-line px-3 text-body text-ink"
                />
              </label>
            ))}
          </div>
          <label className="mt-4 flex items-start gap-2 text-caption text-ink">
            <input
              type="checkbox"
              checked={sourceConfirmed}
              disabled={reviewLocked}
              onChange={(event) => setSourceConfirmed(event.target.checked)}
            />
            원본과 입력값을 직접 대조했습니다.
          </label>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              variant="outlined"
              disabled={reviewLocked || !sourceConfirmed}
              onClick={addReviewedRow}
            >
              확인한 행 추가
            </Button>
            <p role="status" className="text-caption text-ink-2">
              확인한 {targetLabel} {confirmedRows.length}행
            </p>
          </div>
          {confirmedRows.length ? (
            <div className="mt-4 rounded-control border border-line p-3">
              <ul aria-label={`확인한 ${targetLabel}`} className="divide-y divide-line">
                {confirmedRows
                  .slice(confirmedStart, confirmedStart + REVIEW_PAGE_SIZE)
                  .map(({ row, key, sourceLabel }) => (
                    <li
                      key={key}
                      className="flex flex-wrap items-start justify-between gap-2 py-2 text-caption"
                    >
                      <div className="min-w-0 break-words">
                        <strong>{row.name}</strong>
                        <p>
                          {targetType === "PROPERTY"
                            ? [row.address, row.addressDetail].filter(Boolean).join(" ")
                            : [row.customerNumber, row.phone, row.email]
                                .filter(Boolean)
                                .join(" · ")}
                        </p>
                        <p className="text-ink-2">{sourceLabel}</p>
                      </div>
                      <Button
                        variant="outlined"
                        size="sm"
                        aria-label={`${row.name}, ${sourceLabel} 행 제거`}
                        disabled={reviewLocked}
                        onClick={() => {
                          setConfirmedRows((rows) => rows.filter((item) => item.key !== key));
                          setBatchChecked(false);
                        }}
                      >
                        제거
                      </Button>
                    </li>
                  ))}
              </ul>
              {confirmedRows.length > REVIEW_PAGE_SIZE ? (
                <div className="flex flex-wrap items-center gap-2 py-2 text-caption">
                  <Button
                    variant="outlined"
                    size="sm"
                    disabled={confirmedStart === 0}
                    onClick={() => setConfirmedOffset(confirmedStart - REVIEW_PAGE_SIZE)}
                  >
                    이전 확인 행
                  </Button>
                  <span>
                    {confirmedStart + 1}–
                    {Math.min(confirmedStart + REVIEW_PAGE_SIZE, confirmedRows.length)} /{" "}
                    {confirmedRows.length}
                  </span>
                  <Button
                    variant="outlined"
                    size="sm"
                    disabled={confirmedStart + REVIEW_PAGE_SIZE >= confirmedRows.length}
                    onClick={() => setConfirmedOffset(confirmedStart + REVIEW_PAGE_SIZE)}
                  >
                    다음 확인 행
                  </Button>
                </div>
              ) : null}
              <label className="mt-2 flex items-start gap-2 text-caption text-ink">
                <input
                  type="checkbox"
                  checked={batchChecked}
                  disabled={reviewLocked}
                  onChange={(event) => setBatchChecked(event.target.checked)}
                />
                확인한 {targetLabel}만 한 CSV로 보냅니다. 원본·OCR 본문·메모는 이 탭에 유지됩니다.
              </label>
            </div>
          ) : null}
          {intake.notice && !intake.isPending ? (
            <p className="mt-3 text-caption text-ink-2">{intake.notice}</p>
          ) : null}
          {quotaOut ? (
            <p className="mt-3 text-caption text-ink-2">이번 달 가져오기 가능 횟수가 없습니다.</p>
          ) : null}
          {uploadError ? (
            <p role="alert" className="mt-3 text-body text-status-error">
              {uploadError}
            </p>
          ) : null}
          {upload.isPending ? (
            <div className="mt-3">
              <progress
                aria-label="확인한 자료 전송 진행률"
                className="h-2 w-full accent-primary"
                max={100}
                value={uploadProgress}
              />
              <p role="status" className="text-caption text-ink-2">
                {uploadProgress === 100
                  ? "파일 전송 완료. 서버 접수 결과를 확인하고 있습니다."
                  : "확인한 자료를 전송하고 있습니다."}
              </p>
            </div>
          ) : null}
          <div className="mt-4">
            <Button
              isLoading={upload.isPending}
              disabled={
                isReadOnly ||
                !intake.allowed ||
                upload.isSuccess ||
                (!uploadUncertain && (!batches.data || quotaOut || !batchChecked))
              }
              onClick={uploadReviewedBatch}
            >
              {uploadUncertain ? "같은 접수 결과 다시 확인" : "확인한 묶음 업로드·매핑으로 이동"}
            </Button>
          </div>
          <p className="mt-3 text-caption text-ink-2">
            업로드 뒤 매핑과 미리보기에서 다시 확인합니다. {targetLabel} DB 저장은 그 다음의 별도
            실행 단계입니다.
          </p>
        </section>
      ) : null}
    </div>
  );
}
