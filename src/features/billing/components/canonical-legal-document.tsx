import { notFound } from "next/navigation";
import {
  effectiveLegalVersion,
  findLegalDocument,
  legalRequestTime,
  type LegalDocumentSlug,
} from "@/shared/legal/registry";
import { LegalDocumentScreenServer } from "./legal-document-screen.server";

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
  if (selected !== document.version && selected !== document.previous?.version) notFound();
  return (
    <LegalDocumentScreenServer
      slug={slug}
      previousVersion={selected === document.version ? undefined : selected}
      upcomingDate={effectiveVersion === document.version ? undefined : document.effectiveDate}
    />
  );
}
