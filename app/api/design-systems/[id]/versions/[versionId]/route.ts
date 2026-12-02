import { NextResponse } from "next/server";
import { and, desc, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { designSystemVersions, designSystems } from "@/db/schema";
import { getAdminUserId } from "@/lib/admin-auth";
import { deleteBlobFolder } from "@/lib/design-system-data";
import { DS_MAX_FILES } from "@/lib/design-systems";

type Params = { params: Promise<{ id: string; versionId: string }> };

const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });
const notFound = () => NextResponse.json({ error: "Version not found" }, { status: 404 });

async function findVersion({ params }: Params) {
  const { id, versionId } = await params;
  const designSystemId = parseInt(id, 10);
  const [version] = await db
    .select()
    .from(designSystemVersions)
    .where(and(eq(designSystemVersions.id, parseInt(versionId, 10)), eq(designSystemVersions.designSystemId, designSystemId)));
  return version ? { designSystemId, version } : null;
}

/** A relative file path from the export: no leading slash, no "..", nothing odd. */
function cleanPath(value: unknown) {
  if (typeof value !== "string" || !value || value.length > 512) return null;
  const parts = value.split("/");
  if (parts.some((p) => !p || p === "." || p === "..")) return null;
  return value;
}

/** Finishes an upload (files are in Blob), or edits the note of a version. */
export async function PATCH(request: Request, context: Params) {
  if (!(await getAdminUserId())) return unauthorized();

  try {
    const found = await findVersion(context);
    if (!found) return notFound();
    const { designSystemId, version } = found;
    const body = await request.json();

    if ("note" in body && !("files" in body)) {
      const [updated] = await db
        .update(designSystemVersions)
        .set({ note: String(body.note ?? "").trim() || null })
        .where(eq(designSystemVersions.id, version.id))
        .returning();
      return NextResponse.json(updated);
    }

    if (version.status !== "uploading") {
      return NextResponse.json({ error: "This version is already finished" }, { status: 400 });
    }

    // The URL of the folder, taken from an uploaded file; it must be our Blob store and this version's folder
    let baseUrl: URL;
    try {
      baseUrl = new URL(String(body.baseUrl));
    } catch {
      return NextResponse.json({ error: "Invalid file location" }, { status: 400 });
    }
    if (
      baseUrl.protocol !== "https:" ||
      !baseUrl.hostname.endsWith(".public.blob.vercel-storage.com") ||
      decodeURIComponent(baseUrl.pathname) !== `/${version.folder}`
    ) {
      return NextResponse.json({ error: "Invalid file location" }, { status: 400 });
    }

    const files = Array.isArray(body.files) ? body.files.map(cleanPath) : [];
    if (!files.length || files.includes(null) || files.length > DS_MAX_FILES) {
      return NextResponse.json({ error: "Invalid file list" }, { status: 400 });
    }
    if (!files.includes("index.html")) {
      return NextResponse.json({ error: "The export has no index.html" }, { status: 400 });
    }

    const [updated] = await db
      .update(designSystemVersions)
      .set({
        status: "ready",
        baseUrl: baseUrl.toString(),
        files: [...new Set(files as string[])].sort(),
        totalBytes: Math.max(0, Math.round(Number(body.totalBytes) || 0)),
      })
      .where(eq(designSystemVersions.id, version.id))
      .returning();

    // The first finished version is what the client sees; later ones wait until you switch
    const [designSystem] = await db.select().from(designSystems).where(eq(designSystems.id, designSystemId));
    if (designSystem && !designSystem.currentVersionId) {
      await db
        .update(designSystems)
        .set({ currentVersionId: updated.id, updatedAt: new Date() })
        .where(eq(designSystems.id, designSystemId));
    }
    return NextResponse.json(updated);
  } catch (error) {
    console.error("Failed to finish design system version:", error);
    return NextResponse.json({ error: "Failed to finish version" }, { status: 500 });
  }
}

/** Deletes a version and its files; if the client was seeing it, they see the newest other one. */
export async function DELETE(request: Request, context: Params) {
  if (!(await getAdminUserId())) return unauthorized();

  try {
    const found = await findVersion(context);
    if (!found) return notFound();
    const { designSystemId, version } = found;

    await db.delete(designSystemVersions).where(eq(designSystemVersions.id, version.id));

    const [designSystem] = await db.select().from(designSystems).where(eq(designSystems.id, designSystemId));
    if (designSystem?.currentVersionId === version.id) {
      const [fallback] = await db
        .select({ id: designSystemVersions.id })
        .from(designSystemVersions)
        .where(
          and(
            eq(designSystemVersions.designSystemId, designSystemId),
            eq(designSystemVersions.status, "ready"),
            ne(designSystemVersions.id, version.id)
          )
        )
        .orderBy(desc(designSystemVersions.number))
        .limit(1);
      await db
        .update(designSystems)
        .set({ currentVersionId: fallback?.id ?? null, updatedAt: new Date() })
        .where(eq(designSystems.id, designSystemId));
    }

    await deleteBlobFolder(version.folder);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to delete design system version:", error);
    return NextResponse.json({ error: "Failed to delete version" }, { status: 500 });
  }
}
