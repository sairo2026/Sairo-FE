"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useCustomerIntake } from "@/shared/components/feedback/launch-availability";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { Button, ButtonLink } from "@/shared/components/ui/button";
import { PageHeader } from "@/shared/components/ui/page-header";
import { DataMigrationUploadNotice } from "@/shared/legal/data-rights-notices";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { uploadImportFile } from "../api/migration.api";
import { migrationKeys, useImportBatches } from "../hooks/migration-queries";
import {
  findMissingPageNumbers,
  inspectScanFile,
  isSupportedScanFile,
  parseOcrJsonl,
  reviewedPropertyCsv,
  validateScanFiles,
} from "../model/scan-intake";
import type { OcrPage, ReviewedProperty, ScanItem } from "../model/scan-intake";
import { describeMigrationError } from "../model/messages";

const EMPTY_PROPERTY: ReviewedProperty = { name: "", address: "", addressDetail: "" };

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

export function ScanIntakeScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { role, isReadOnly } = useOfficeAccess();
  const intake = useCustomerIntake();
  const batches = useImportBatches();
  const folderInput = useRef<HTMLInputElement>(null);
  const pauseRef = useRef(false);
  const runningBatchRef = useRef<number | null>(null);
  const batchRef = useRef(0);
  const cursorRef = useRef(0);
  const entriesRef = useRef<ScanItem[]>([]);
  const uploadPhaseRef = useRef<"idle" | "pending" | "succeeded">("idle");
  const [items, setItems] = useState<ScanItem[]>([]);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pages, setPages] = useState<OcrPage[]>([]);
  const [activePage, setActivePage] = useState<OcrPage | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [excludedCount, setExcludedCount] = useState(0);
  const [reviewedProperty, setReviewedProperty] = useState<ReviewedProperty>(EMPTY_PROPERTY);
  const [sourceConfirmed, setSourceConfirmed] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const upload = useMutation({
    mutationFn: uploadImportFile,
    onSuccess: async (batch) => {
      uploadPhaseRef.current = "succeeded";
      queryClient.setQueryData(migrationKeys.sheets(batch.batchId), batch);
      await queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
      router.push(`/import/${batch.batchId}`);
    },
    onError: (caught) => {
      uploadPhaseRef.current = "idle";
      setUploadError(describeMigrationError(caught, "검수한 정형 결과를 올리지 못했습니다."));
    },
  });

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
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
      setPreviewUrl(null);
    };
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
        } catch (caught) {
          if (batchRef.current === batch) {
            updateItem(item.id, {
              state: "UNREADABLE",
              issues: [
                ...item.issues,
                caught instanceof Error &&
                caught.message.startsWith("SHA-256 계산을 지원하지 않는 환경")
                  ? caught.message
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
    if (uploadPhaseRef.current === "pending" || upload.isPending) return;
    const selected = Array.from(fileList ?? []);
    const files = source === "folder" ? selected.filter(isSupportedScanFile) : selected;
    setExcludedCount(source === "folder" ? selected.length - files.length : 0);
    const validation = validateScanFiles(files);
    setError(validation);
    if (validation || isReadOnly) return;
    uploadPhaseRef.current = "idle";
    batchRef.current += 1;
    pauseRef.current = false;
    setPaused(false);
    cursorRef.current = 0;
    setPages([]);
    setActivePage(null);
    setReviewNotes({});
    upload.reset();
    setReviewedProperty(EMPTY_PROPERTY);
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
    if (!file || uploadPhaseRef.current === "pending" || upload.isPending) return;
    uploadPhaseRef.current = "idle";
    upload.reset();
    setPages([]);
    setActivePage(null);
    setReviewedProperty(EMPTY_PROPERTY);
    setSourceConfirmed(false);
    setUploadError(null);
    try {
      if (file.size > 10 * 1024 * 1024)
        throw new Error("검수 결과는 10MiB 이하로 나누어 선택해 주세요.");
      const parsed = parseOcrJsonl(await file.text());
      const matched = parsed.filter((page) =>
        entriesRef.current.some(
          (item) => item.name === page.name && item.digest === page.document_digest,
        ),
      );
      if (!matched.length) throw new Error("선택한 원본과 SHA-256이 일치하는 OCR 결과가 없습니다.");
      matched.sort(
        (a, b) =>
          reviewPriority(a) - reviewPriority(b) ||
          a.name.localeCompare(b.name) ||
          a.number - b.number,
      );
      setPages(matched);
      setActivePage(matched[0] ?? null);
      setReviewedProperty(EMPTY_PROPERTY);
      setSourceConfirmed(false);
      setUploadError(null);
      setError(
        parsed.length === matched.length
          ? null
          : `${parsed.length - matched.length}개 페이지는 원본 이름·SHA-256이 달라 제외했습니다.`,
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "검수 결과를 열 수 없습니다.");
    }
  }

  function submitReviewedProperty() {
    setUploadError(null);
    if (
      !activePage ||
      !sourceConfirmed ||
      isReadOnly ||
      !intake.allowed ||
      upload.isPending ||
      upload.isSuccess ||
      uploadPhaseRef.current !== "idle"
    )
      return;
    if (!batches.data || batches.data.remainingThisMonth <= 0) {
      setUploadError("이번 달 가져오기 가능 횟수가 없습니다. 기존 이력을 확인해 주세요.");
      return;
    }
    const source = entriesRef.current.find(
      (item) => item.name === activePage.name && item.digest === activePage.document_digest,
    );
    if (!source || (source.state !== "READY" && source.state !== "REVIEW_REQUIRED")) {
      setUploadError("확인 가능한 원본과 SHA-256이 일치하지 않습니다.");
      return;
    }
    try {
      const csv = reviewedPropertyCsv(reviewedProperty);
      const file = new File([csv], "scanned-property-reviewed.csv", {
        type: "text/csv;charset=utf-8",
      });
      uploadPhaseRef.current = "pending";
      upload.mutate({ file, targetType: "PROPERTY" });
    } catch (caught) {
      setUploadError(caught instanceof Error ? caught.message : "정형 결과를 확인해 주세요.");
    }
  }

  if (role !== "OWNER") return <ErrorScreen kind="forbidden" />;
  const checked = items.filter(
    (item) => item.state !== "QUEUED" && item.state !== "CHECKING",
  ).length;
  const pageKey = activePage
    ? `${activePage.document_digest}:${activePage.number}:${activePage.name}`
    : "";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="종이 장부 자료 준비"
        description="스캔 원본을 이 기기에서 대조하고 직접 확정한 정형 필드만 기존 가져오기로 연결합니다."
      />
      <DataMigrationUploadNotice />
      <div
        role="status"
        className="rounded-control border border-line bg-primary-soft p-4 text-body text-ink"
      >
        원본 업로드·OCR 실행·DB 저장은 연결되지 않았습니다. 검수자가 확정한 정형 매물 CSV만 기존
        가져오기 API로 올립니다. 원본과 OCR 결과·메모는 이 탭에서만 유지되며 새로고침하면
        사라집니다.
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
      >
        <h2 id="scan-select-title" className="text-h3 font-semibold text-ink">
          스캔 결과 선택
        </h2>
        <p className="mt-2 text-body text-ink-2">
          자동급지·북스캐너·거치 촬영 결과의 PDF 또는 이미지를 여러 개 선택할 수 있습니다. 폴더는
          누른 뒤 직접 선택할 때만 읽습니다.
        </p>
        <div className="mt-4 flex flex-wrap gap-4">
          <label className="flex flex-col gap-1 text-caption font-semibold text-ink">
            파일 여러 개 선택
            <input
              data-testid="scan-files"
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp"
              disabled={isReadOnly || upload.isPending}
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
              disabled={isReadOnly || upload.isPending}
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
          BE 로컬 실행의 JSONL 결과를 선택하면 원본 SHA와 이름을 확인한 페이지부터 표시합니다.
          신뢰도·매물 필드 추출은 아직 제공되지 않습니다.
        </p>
        <label className="mt-4 flex flex-col gap-1 text-caption font-semibold text-ink">
          합성 OCR 결과 JSONL 선택
          <input
            data-testid="ocr-result"
            type="file"
            accept=".jsonl"
            disabled={isReadOnly || upload.isPending || checked !== items.length}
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
              {pages.map((page) => {
                const key = `${page.document_digest}:${page.number}:${page.name}`;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={upload.isPending}
                    onClick={() => {
                      if (uploadPhaseRef.current === "pending" || upload.isPending) return;
                      if (pageKey === key) return;
                      uploadPhaseRef.current = "idle";
                      setActivePage(page);
                      setReviewedProperty(EMPTY_PROPERTY);
                      setSourceConfirmed(false);
                      setUploadError(null);
                      upload.reset();
                    }}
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
            </div>
            {activePage ? (
              <div className="grid gap-4 xl:grid-cols-2">
                <div>
                  <h3 className="font-semibold text-ink">원본</h3>
                  {previewUrl && /\.(png|jpe?g|webp)$/i.test(activePage.name) ? (
                    <Image
                      src={previewUrl}
                      alt={`${activePage.name} 원본`}
                      width={1200}
                      height={800}
                      unoptimized
                      className="mt-2 max-h-[480px] w-full rounded-control border border-line object-contain"
                    />
                  ) : previewUrl ? (
                    <>
                      <a
                        href={previewUrl}
                        download={activePage.name}
                        className="mt-2 inline-block text-primary underline"
                      >
                        원본 PDF 내려받기
                      </a>
                      <p className="mt-2 text-caption text-ink-2">
                        PDF 뷰어에서 {activePage.number}쪽을 직접 확인해 주세요. 뷰어에 따라 쪽
                        이동이 자동 적용되지 않을 수 있습니다.
                      </p>
                    </>
                  ) : (
                    <p className="mt-2 text-caption text-ink-2">일치하는 원본이 없습니다.</p>
                  )}
                </div>
                <div>
                  <h3 className="font-semibold text-ink">
                    인식 결과 · {activePage.engine ?? "엔진 정보 없음"}
                  </h3>
                  <pre className="mt-2 max-h-[300px] overflow-auto whitespace-pre-wrap rounded-control border border-line bg-board p-3 text-body text-ink">
                    {activePage.text || "인식된 글자가 없습니다."}
                  </pre>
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
            확인한 매물 1행을 기존 가져오기로 연결
          </h2>
          <p className="mt-2 text-body text-ink-2">
            {activePage.name} · {activePage.number}쪽의 원본을 직접 보고 입력해 주세요. OCR 글자는
            자동으로 입력되지 않습니다. 파일 1개에 매물이 여러 건이면 각 행을 따로 검수해야 합니다.
          </p>
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            {(
              [
                ["name", "매물명", true],
                ["address", "기본주소", true],
                ["addressDetail", "상세주소", false],
              ] as const
            ).map(([key, label, required]) => (
              <label key={key} className="flex flex-col gap-1 text-caption font-semibold text-ink">
                {label}
                {required ? " *" : ""}
                <input
                  type="text"
                  value={reviewedProperty[key]}
                  maxLength={key === "name" ? 100 : 255}
                  autoComplete="off"
                  disabled={isReadOnly || upload.isPending}
                  onChange={(event) => {
                    setReviewedProperty((current) => ({ ...current, [key]: event.target.value }));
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
              disabled={isReadOnly || upload.isPending}
              onChange={(event) => setSourceConfirmed(event.target.checked)}
            />
            원본과 입력값을 직접 대조했습니다. 원본·OCR 본문·메모를 보내지 않고 위 세 필드만 정형
            CSV로 올립니다.
          </label>
          {intake.notice ? <p className="mt-3 text-caption text-ink-2">{intake.notice}</p> : null}
          {batches.data && batches.data.remainingThisMonth <= 0 ? (
            <p className="mt-3 text-caption text-ink-2">이번 달 가져오기 가능 횟수가 없습니다.</p>
          ) : null}
          {uploadError ? (
            <p role="alert" className="mt-3 text-body text-status-error">
              {uploadError}
            </p>
          ) : null}
          <div className="mt-4">
            <Button
              isLoading={upload.isPending}
              disabled={
                isReadOnly ||
                !intake.allowed ||
                !batches.data ||
                batches.data.remainingThisMonth <= 0 ||
                !sourceConfirmed ||
                upload.isSuccess
              }
              onClick={submitReviewedProperty}
            >
              확인한 1행 업로드·매핑으로 이동
            </Button>
          </div>
          <p className="mt-3 text-caption text-ink-2">
            업로드 뒤 매핑과 미리보기에서 다시 확인합니다. 매물 DB 저장은 그 다음의 별도 실행
            단계입니다.
          </p>
        </section>
      ) : null}
    </div>
  );
}
