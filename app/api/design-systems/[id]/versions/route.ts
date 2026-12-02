import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { eq, max } from "drizzle-orm";
import { db } from "@/db";
import { designSystemVersions, designSystems } from "@/db/schema";
import { getAdminUserId } from "@/lib/admin-auth";
import { designSystemFolder } from "@/lib/design-system-data";

/**
 * Starts a new version: reserves its number and a Blob folder with a random part,
 * so the public file URLs can't be guessed. The browser uploads into it, then finishes it.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getAdminUserId())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;
    const designSystemId = parseInt(id, 10);
    const body = await request.json().catch(() => ({}));

    const [designSystem] = await db.select().from(designSystems).where(eq(designSystems.id, designSystemId));
    if (!designSystem) return NextResponse.json({ error: "Design system not found" }, { status: 404 });

    const [{ last }] = await db
      .select({ last: max(designSystemVersions.number) })
      .from(designSystemVersions)
      .where(eq(designSystemVersions.designSystemId, designSystemId));

    const [created] = await db
      .insert(designSystemVersions)
      .values({
        designSystemId,
        number: (last ?? 0) + 1,
        note: String(body.note ?? "").trim() || null,
        folder: `${designSystemFolder(designSystemId)}${randomBytes(12).toString("base64url")}/`,
      })
      .returning();
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    console.error("Failed to start design system version:", error);
    return NextResponse.json({ error: "Failed to start version" }, { status: 500 });
  }
}
