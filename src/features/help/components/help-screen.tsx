"use client";

import Link from "next/link";
import { decideAccess } from "@/features/auth/model/access-policy";
import { TextLink } from "@/shared/components/feedback/page-parts";
import { PageHeader } from "@/shared/components/ui/page-header";
import { useIsNativeApp } from "@/shared/lib/native-app";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useWorkFeature } from "@/shared/session/work-features";
import { HELP_COPY, HELP_SECTIONS } from "../model/help-content";
import type { HelpLink, HelpSection } from "../model/help-content";

const LINK_CLASS =
  "group flex min-h-12 items-center justify-between gap-3 rounded-control border border-line bg-white px-4 py-3 font-semibold text-ink clickable-row";

/** 쿼리를 뺀 주소. 접근 규칙은 경로만 보고 판정한다. */
function pathOf(href: string): string {
  return href.split("?")[0] ?? href;
}

function sectionDomId(section: HelpSection): string {
  return `help-${section.id}`;
}

function SectionLinks({
  section,
  canOpen,
}: {
  section: HelpSection;
  canOpen: (link: HelpLink) => boolean;
}) {
  const links = section.links.filter(canOpen);
  if (links.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-body font-semibold text-ink-2">{HELP_COPY.linksTitle}</h3>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {links.map((link) => (
          <li key={link.href}>
            <Link href={link.href} className={LINK_CLASS}>
              {link.label}
              <span aria-hidden="true" className="clickable-arrow">
                ›
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function HelpSectionCard({
  section,
  index,
  canOpen,
}: {
  section: HelpSection;
  index: number;
  canOpen: (link: HelpLink) => boolean;
}) {
  const titleId = `${sectionDomId(section)}-title`;
  return (
    <section
      id={sectionDomId(section)}
      aria-labelledby={titleId}
      className="flex scroll-mt-24 flex-col gap-5 rounded-card border border-line bg-white px-5 py-6 sm:px-8"
    >
      <div className="flex flex-col gap-2">
        <h2 id={titleId} className="text-h3 font-semibold text-ink">
          {index + 1}. {section.title}
        </h2>
        <p className="text-body text-ink-2">{section.summary}</p>
      </div>
      <ol className="flex list-decimal flex-col gap-3 pl-6 text-body text-ink marker:font-semibold marker:text-primary">
        {section.steps.map((step) => (
          <li key={step} className="pl-1">
            {step}
          </li>
        ))}
      </ol>
      {section.notes.length > 0 ? (
        <ul className="flex flex-col gap-2 rounded-control bg-surface px-4 py-3 text-caption text-ink-2">
          {section.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      ) : null}
      <SectionLinks section={section} canOpen={canOpen} />
    </section>
  );
}

/** 로그인한 사용자를 위한 정적 사용법 안내. 지금 열 수 없는 화면의 바로 가기와 서버에 아직 없는 기능의 안내는 숨긴다. */
export function HelpScreen() {
  const { context, canImport } = useOfficeAccess();
  const hasWorkspace = decideAccess(context, "/home").kind === "allow";
  // 앱에서 연 화면에는 브라우저 설치와 구독·결제 안내를 보이지 않는다.
  const isNativeApp = useIsNativeApp();
  const { status: overview } = useWorkFeature("homeOverview");
  const sections = HELP_SECTIONS.filter(
    (section) => !(isNativeApp && section.webOnly) && (!section.feature || overview === "on"),
  );
  const canOpen = (link: HelpLink) =>
    link.access === "open" || decideAccess(context, pathOf(link.href), canImport).kind === "allow";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={HELP_COPY.title}
        description={HELP_COPY.description}
        actions={
          hasWorkspace ? undefined : <TextLink href="/account">{HELP_COPY.backToAccount}</TextLink>
        }
      />
      <nav
        aria-label={HELP_COPY.tocLabel}
        className="rounded-card border border-line bg-surface px-5 py-6 sm:px-8"
      >
        <h2 className="mb-3 text-h3 font-semibold text-ink">{HELP_COPY.tocTitle}</h2>
        <ol className="grid grid-cols-1 gap-x-8 gap-y-1 sm:grid-cols-2">
          {sections.map((section, index) => (
            <li key={section.id}>
              <a
                href={`#${sectionDomId(section)}`}
                className="inline-flex min-h-11 items-center py-1 text-body font-semibold text-primary clickable-link"
              >
                {index + 1}. {section.title}
              </a>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-caption text-ink-2">
          {HELP_COPY.textSizeTip}{" "}
          <TextLink href="/account" className="whitespace-nowrap">
            {HELP_COPY.textSizeLink}
          </TextLink>
        </p>
      </nav>
      {sections.map((section, index) => (
        <HelpSectionCard key={section.id} section={section} index={index} canOpen={canOpen} />
      ))}
      <p className="text-caption text-ink-2">{HELP_COPY.linkHidden}</p>
      <p className="text-caption text-ink-2">{HELP_COPY.disclaimer}</p>
    </div>
  );
}
