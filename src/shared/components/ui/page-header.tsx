import type { ReactNode } from "react";
import { cn } from "@/shared/lib/cn";
import { Breadcrumb, type BreadcrumbItem } from "./breadcrumb";

export type PageHeaderProps = {
  title: string;
  description?: string;
  descriptionSize?: "body" | "caption";
  actions?: ReactNode;
  breadcrumb?: readonly BreadcrumbItem[];
  /**
   * 상세 화면 머리말. 설명을 제목 8px 아래 14px로 두고, 높이 40 버튼을 제목 묶음 아래쪽에 맞춰 8px 간격으로 놓는다.
   * 지정하지 않으면 기존 배치를 그대로 쓴다.
   */
  layout?: "default" | "detail";
};

export function PageHeader({
  title,
  description,
  descriptionSize = "body",
  actions,
  breadcrumb,
  layout = "default",
}: PageHeaderProps) {
  const isDetail = layout === "detail";
  const isCaption = isDetail || descriptionSize === "caption";
  const header = (
    <header
      className={cn(
        "flex flex-wrap justify-between gap-4 pb-0",
        isDetail ? "items-end" : "items-start",
      )}
    >
      <div
        className={cn("flex min-w-0 flex-col", isDetail ? "gap-2" : isCaption ? "gap-1" : "gap-4")}
      >
        <h1 className="text-h1 font-bold text-ink">{title}</h1>
        {description ? (
          <p className={cn(isCaption ? "text-caption" : "text-body", "text-ink-2")}>
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className={cn("flex items-center", isDetail ? "flex-wrap gap-2" : "min-h-12 gap-3")}>
          {actions}
        </div>
      ) : null}
    </header>
  );
  if (!breadcrumb || breadcrumb.length === 0) return header;
  return (
    <div className="flex flex-col gap-2">
      <Breadcrumb items={breadcrumb} />
      {header}
    </div>
  );
}
