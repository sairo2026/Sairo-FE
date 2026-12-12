import { notFound } from "next/navigation";
import {
  effectiveLegalVersion,
  findLegalDocument,
  isPublishedLegalVersion,
  legalRequestTime,
  type LegalDocumentSlug,
} from "@/shared/legal/registry";
import { loadPublicCompanyInfo } from "@/shared/lib/server-public-data";
import { LegalDocumentScreen } from "./legal-document-screen";

export type LegalVersionQuery = Promise<{ version?: string | string[] }>;

export async function CanonicalLegalDocument({
  slug,
  searchParams,
}: {
  slug: LegalDocumentSlug;
  searchParams: LegalVersionQuery;
}) {
  // Reading searchParams opts the public page into request-time rendering.
  const { version } = await searchParams;
  const document = findLegalDocument(slug);
  if (!document) notFound();
  const effectiveVersion = effectiveLegalVersion(document, legalRequestTime());
  const selected = version ?? effectiveVersion;
  if (typeof selected !== "string" || !isPublishedLegalVersion(document, selected)) notFound();
  return (
    <LegalDocumentScreen
      slug={slug}
      previousVersion={selected === document.version ? undefined : selected}
      upcomingDate={effectiveVersion === document.version ? undefined : document.effectiveDate}
      initialCompanyInfo={await loadPublicCompanyInfo()}
    />
  );
}
