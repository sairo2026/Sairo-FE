import { notFound } from "next/navigation";
import {
  canonicalLegalVersion,
  effectiveLegalVersion,
  findLegalDocument,
  isPublishedLegalVersion,
  legalRequestTime,
  legalVersionEffectiveLabel,
  type LegalDocumentSlug,
} from "@/shared/legal/registry";
import {
  confirmedPublicLegalVersion,
  loadPublicCompanyInfo,
} from "@/shared/lib/server-public-data";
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
  const asOf = legalRequestTime();
  const effectiveVersion = await confirmedPublicLegalVersion(document, asOf);
  const selected =
    typeof version === "string"
      ? canonicalLegalVersion(slug, version)
      : (version ?? effectiveVersion);
  if (typeof selected !== "string" || !isPublishedLegalVersion(document, selected, asOf))
    notFound();
  return (
    <LegalDocumentScreen
      slug={slug}
      previousVersion={selected === document.version ? undefined : selected}
      asOf={asOf}
      activeVersion={effectiveVersion}
      upcomingDate={
        effectiveVersion === effectiveLegalVersion(document, asOf) &&
        effectiveVersion !== document.version &&
        (selected === effectiveVersion || selected === document.version) &&
        isPublishedLegalVersion(document, document.version, asOf)
          ? legalVersionEffectiveLabel(document)
          : undefined
      }
      initialCompanyInfo={await loadPublicCompanyInfo()}
    />
  );
}
