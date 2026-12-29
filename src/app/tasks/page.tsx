import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { TaskListScreen } from "@/features/home/components/task-list-screen";
import { parseTaskListPreset } from "@/features/home/model/work-scope";

export const metadata: Metadata = { title: "업무" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const preset = parseTaskListPreset(await searchParams);
  return (
    <OfficeAccessShell activeKey="home">
      <TaskListScreen key={JSON.stringify(preset)} preset={preset} />
    </OfficeAccessShell>
  );
}
