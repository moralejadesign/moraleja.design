import { NextResponse } from "next/server";
import { db } from "@/db";
import { designSystems } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getAdminUserId } from "@/lib/admin-auth";
import { shareChanges, type ShareAction } from "@/lib/budget-share";

/** Manages the client link: create, turn on/off, new PIN, new link, unlock. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!(await getAdminUserId())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;
    const designSystemId = parseInt(id, 10);
    const { action } = (await request.json()) as { action: ShareAction };

    const [designSystem] = await db.select().from(designSystems).where(eq(designSystems.id, designSystemId));
    if (!designSystem) {
      return NextResponse.json({ error: "Design system not found" }, { status: 404 });
    }

    const changes = shareChanges(action, designSystem);
    if (!changes) {
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }

    const [updated] = await db
      .update(designSystems)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(designSystems.id, designSystemId))
      .returning();

    return NextResponse.json(updated);
  } catch (error) {
    console.error("Failed to update design system link:", error);
    return NextResponse.json({ error: "Failed to update design system link" }, { status: 500 });
  }
}
