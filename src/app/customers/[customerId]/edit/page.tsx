import type { Metadata } from "next";
import { LaunchAvailability } from "@/shared/components/feedback/launch-availability";
import { notFound } from "next/navigation";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { CustomerEditScreen } from "@/features/customer/components/customer-form-screen";

export const metadata: Metadata = { title: "고객 수정" };

export default async function Page({ params }: { params: Promise<{ customerId: string }> }) {
  const { customerId } = await params;
  const id = Number(customerId);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  return (
    <OfficeAccessShell activeKey="customers">
      <LaunchAvailability
        feature="customerIntake"
        withinMain
        back={{ href: `/customers/${id}`, label: "고객 상세 보기" }}
      >
        <CustomerEditScreen customerId={id} />
      </LaunchAvailability>
    </OfficeAccessShell>
  );
}
