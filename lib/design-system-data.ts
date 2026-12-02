import { cookies } from "next/headers";
import { and, asc, eq } from "drizzle-orm";
import { del, list } from "@vercel/blob";
import { db } from "@/db";
import { designSystemVersions, designSystems, type DesignSystem } from "@/db/schema";
import { accessCookieName, hasValidAccess, signText } from "./budget-share";
import type { DesignSystemWithVersions } from "./design-systems";

// Server-only: data loading and access checks for the admin API, the client link (/s/[token])
// and the site itself (/ds/[slug]). Kept out of "use server" files so the browser can't call them.

export async function loadDesignSystem(id: number): Promise<DesignSystemWithVersions | null> {
  const [designSystem] = await db.select().from(designSystems).where(eq(designSystems.id, id));
  if (!designSystem) return null;
  const versions = await db
    .select()
    .from(designSystemVersions)
    .where(eq(designSystemVersions.designSystemId, id))
    .orderBy(asc(designSystemVersions.number));
  return { ...designSystem, versions };
}

export async function findDesignSystemByToken(token: string) {
  const [designSystem] = await db
    .select()
    .from(designSystems)
    .where(and(eq(designSystems.shareToken, token), eq(designSystems.shareEnabled, true)));
  return designSystem;
}

// ── Client access: a cookie set when the PIN is entered at /s/[token] ──

/** Sent with every request so /ds/[slug] can check it; new PIN or new link invalidates it. */
export const clientCookie = (designSystem: Pick<DesignSystem, "shareToken">) =>
  accessCookieName(designSystem.shareToken!, "ds");

export function clientHasAccess(designSystem: DesignSystem, cookie: string | undefined) {
  if (!designSystem.shareEnabled || !designSystem.shareToken || !designSystem.sharePin) return false;
  return hasValidAccess(cookie, designSystem.shareToken, designSystem.sharePin);
}

/** Whether this browser entered the PIN of the link (the page at /s/[token] skips the form then). */
export async function authorizedByToken(token: string) {
  const designSystem = await findDesignSystemByToken(token);
  if (!designSystem) return null;
  const cookie = (await cookies()).get(clientCookie(designSystem))?.value;
  return clientHasAccess(designSystem, cookie) ? designSystem : null;
}

// ── Admin preview: a short-lived signed cookie that opens any version of one design system ──

export const PREVIEW_HOURS = 12;
export const previewCookie = (slug: string) => `ds_preview_${slug}`;

export function signPreview(slug: string, versionId: number) {
  const expires = Date.now() + PREVIEW_HOURS * 60 * 60 * 1000;
  return `${versionId}.${expires}.${signText(`ds-preview:${slug}:${versionId}:${expires}`)}`;
}

/** The version id a valid preview cookie opens, or null. */
export function readPreview(slug: string, cookie: string | undefined) {
  const [id, expires, signature] = cookie?.split(".") ?? [];
  if (!id || !expires || !signature || Number(expires) < Date.now()) return null;
  if (signText(`ds-preview:${slug}:${id}:${expires}`) !== signature) return null;
  return Number(id);
}

// ── Files ──

/** The Blob folder that holds a design system's versions. */
export const designSystemFolder = (id: number) => `design-systems/${id}/`;

/** Deletes every file under a Blob folder; a failure is logged and never undoes the database change. */
export async function deleteBlobFolder(prefix: string) {
  try {
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor, limit: 1000 });
      if (page.blobs.length) await del(page.blobs.map((b) => b.url));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
  } catch (error) {
    console.error(`Failed to delete design system files under ${prefix}:`, error);
  }
}
