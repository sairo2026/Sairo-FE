import type { Metadata } from "next";
import { Suspense } from "react";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { TaskListRoute } from "@/features/home/components/task-list-route";

export const metadata: Metadata = { title: "업무" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="home">
      <Suspense>
        <TaskListRoute />
      </Suspense>
    </OfficeAccessShell>
  );
}
