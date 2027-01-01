"use client";

import { DataTable } from "@/shared/components/ui/data-table";
import type { DataTableProps } from "@/shared/components/ui/data-table";
import { visibleItems } from "./item-layout";
import { LayoutSettings } from "./layout-settings";
import { useItemLayout } from "./use-item-layout";

/** 구성원이 열 보이기와 순서를 정할 수 있는 표. 기능이 꺼져 있으면 DataTable과 같다. */
export function ArrangedTable<Row>({
  viewKey,
  fixedKeys,
  ...table
}: DataTableProps<Row> & {
  /** 저장할 때 쓰는 화면 이름. 소문자로 시작하는 영문·숫자·점·붙임표만 쓴다. */
  viewKey: string;
  /** 숨기거나 옮길 수 없는 열. 상세로 들어가는 첫 열과 선택 열이다. */
  fixedKeys: readonly string[];
}) {
  const { isSupported, isReady, layout, version, save, reset } = useItemLayout(viewKey);
  const columns = isSupported ? visibleItems(table.columns, layout, fixedKeys) : table.columns;
  return (
    <>
      {isReady ? (
        <div className="mb-3">
          <LayoutSettings
            buttonLabel="열 설정"
            title={`${table.caption} 열 설정`}
            items={table.columns.map((column) => ({ key: column.key, label: column.header }))}
            fixedKeys={fixedKeys}
            layout={layout}
            version={version}
            onSave={save}
            onReset={reset}
          />
        </div>
      ) : null}
      <DataTable {...table} columns={columns} />
    </>
  );
}
