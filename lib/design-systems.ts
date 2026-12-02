import type { BudgetLanguage, DesignSystem, DesignSystemVersion } from "@/db/schema";

// Client-safe settings and helpers for design systems (server-only code is in design-system-data.ts)

/** Where a design system is served; its export must be built with this base path. */
export const designSystemBasePath = (slug: string) => `/ds/${slug}`;

/** The command that builds a design system for this address. */
export const exportCommand = (slug: string) => `EXPORT_BASE_PATH=${designSystemBasePath(slug)} npm run export`;

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SLUG_MAX_LENGTH = 48;

export function slugify(value: string) {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, SLUG_MAX_LENGTH);
}

export const versionLabel = (number: number) => `v${number}`;

/** Upload limits: the whole export, and a single file. */
export const DS_MAX_FILES = 5000;
export const DS_MAX_FILE_MB = 100;
/** Files the exporter's OS adds that the site never needs. */
export const DS_IGNORED_FILES = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|\.git\/.*)$/;

/** A design system with every version, as the admin API returns it. */
export type DesignSystemWithVersions = DesignSystem & { versions: DesignSystemVersion[] };

/** A row in the admin list. */
export type DesignSystemListItem = DesignSystem & { versions: number; currentVersion: number | null };

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Words on the pages the client may see before the site opens. */
export const DS_COPY: Record<BudgetLanguage, { noAccess: string; noAccessHelp: string; empty: string }> = {
  es: {
    noAccess: "Este design system es privado",
    noAccessHelp: "Ábrelo desde el link que te enviamos e ingresa el PIN.",
    empty: "Este design system aún no tiene una versión publicada.",
  },
  en: {
    noAccess: "This design system is private",
    noAccessHelp: "Open it from the link we sent you and enter the PIN.",
    empty: "This design system has no published version yet.",
  },
};
