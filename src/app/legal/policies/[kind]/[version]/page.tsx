import { notFound, redirect } from "next/navigation";
import { LegalDocumentScreenServer } from "@/features/billing/components/legal-document-screen.server";
import { PublicBusinessFooterServer } from "@/features/billing/components/public-business-footer.server";
import { PublicSiteLayout } from "@/shared/layouts/layouts";
import {
  canonicalLegalVersion,
  findLegalDocumentByPolicyKind,
  isPublishedLegalVersion,
} from "@/shared/legal/registry";

export default async function Page({
  params,
}: {
  params: Promise<{ kind: string; version: string }>;
}) {
  const { kind, version: requestedVersion } = await params;
  if (kind.toUpperCase() === "PRICING") redirect("/pricing");
  const document = findLegalDocumentByPolicyKind(kind);
  if (!document) notFound();
  const version = canonicalLegalVersion(document.slug, requestedVersion);
  const previousVersion =
    document.version === version
      ? undefined
      : isPublishedLegalVersion(document, version)
        ? version
        : notFound();
  return (
    <PublicSiteLayout footer={<PublicBusinessFooterServer />}>
      <LegalDocumentScreenServer slug={document.slug} previousVersion={previousVersion} />
    </PublicSiteLayout>
  );
}
