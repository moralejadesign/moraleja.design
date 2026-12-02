import { NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { designSystemVersions, designSystems, type NewDesignSystem } from "@/db/schema";
import { getAdminUserId } from "@/lib/admin-auth";
import { deleteBlobFolder, designSystemFolder, loadDesignSystem } from "@/lib/design-system-data";
import { SLUG_MAX_LENGTH, SLUG_PATTERN } from "@/lib/design-systems";

const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });
const notFound = () => NextResponse.json({ error: "Design system not found" }, { status: 404 });

/** The design system with every version. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getAdminUserId())) return unauthorized();

  try {
    const { id } = await params;
    const designSystem = await loadDesignSystem(parseInt(id, 10));
    return designSystem ? NextResponse.json(designSystem) : notFound();
  } catch (error) {
    console.error("Failed to fetch design system:", error);
    return NextResponse.json({ error: "Failed to fetch design system" }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getAdminUserId())) return unauthorized();

  try {
    const { id } = await params;
    const designSystemId = parseInt(id, 10);
    const body = await request.json();
    const current = await loadDesignSystem(designSystemId);
    if (!current) return notFound();

    const changes: Partial<NewDesignSystem> = {};
    if ("brandName" in body) {
      const brandName = String(body.brandName ?? "").trim();
      if (!brandName) return NextResponse.json({ error: "Brand name is required" }, { status: 400 });
      changes.brandName = brandName;
    }
    if ("language" in body) changes.language = body.language === "en" ? "en" : "es";
    if ("internalNotes" in body) changes.internalNotes = String(body.internalNotes ?? "") || null;

    // Exports are built for one address, so it only changes while nothing has been uploaded
    if ("slug" in body && body.slug !== current.slug) {
      const slug = String(body.slug ?? "");
      if (current.versions.length) {
        return NextResponse.json({ error: "The address can't change once a version is uploaded" }, { status: 400 });
      }
      if (!SLUG_PATTERN.test(slug) || slug.length > SLUG_MAX_LENGTH) {
        return NextResponse.json({ error: "The address can only use letters, numbers and dashes" }, { status: 400 });
      }
      const [taken] = await db
        .select({ id: designSystems.id })
        .from(designSystems)
        .where(and(eq(designSystems.slug, slug), ne(designSystems.id, designSystemId)));
      if (taken) return NextResponse.json({ error: `/ds/${slug} is already used by another design system` }, { status: 409 });
      changes.slug = slug;
    }

    // Which version the client sees
    if ("currentVersionId" in body) {
      const version = current.versions.find((v) => v.id === Number(body.currentVersionId));
      if (!version || version.status !== "ready") {
        return NextResponse.json({ error: "Version not found" }, { status: 400 });
      }
      changes.currentVersionId = version.id;
    }

    const [updated] = await db
      .update(designSystems)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(designSystems.id, designSystemId))
      .returning();
    return updated ? NextResponse.json(updated) : notFound();
  } catch (error) {
    console.error("Failed to update design system:", error);
    return NextResponse.json({ error: "Failed to update design system" }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getAdminUserId())) return unauthorized();

  try {
    const { id } = await params;
    const designSystemId = parseInt(id, 10);
    // Versions go with it (on delete cascade); then their files
    await db.delete(designSystemVersions).where(eq(designSystemVersions.designSystemId, designSystemId));
    const [deleted] = await db.delete(designSystems).where(eq(designSystems.id, designSystemId)).returning();
    if (!deleted) return notFound();

    await deleteBlobFolder(designSystemFolder(designSystemId));
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to delete design system:", error);
    return NextResponse.json({ error: "Failed to delete design system" }, { status: 500 });
  }
}
