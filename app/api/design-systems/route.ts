import { NextResponse } from "next/server";
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { designSystemVersions, designSystems, type BudgetLanguage } from "@/db/schema";
import { getAdminUserId } from "@/lib/admin-auth";
import { SLUG_MAX_LENGTH, SLUG_PATTERN, slugify, type DesignSystemListItem } from "@/lib/design-systems";

export async function GET() {
  if (!(await getAdminUserId())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const items = await db.select().from(designSystems).orderBy(desc(designSystems.createdAt));
    const versions = items.length
      ? await db
          .select({
            id: designSystemVersions.id,
            designSystemId: designSystemVersions.designSystemId,
            number: designSystemVersions.number,
          })
          .from(designSystemVersions)
          .where(inArray(designSystemVersions.designSystemId, items.map((d) => d.id)))
      : [];

    const result: DesignSystemListItem[] = items.map((d) => {
      const own = versions.filter((v) => v.designSystemId === d.id);
      return {
        ...d,
        versions: own.length,
        currentVersion: own.find((v) => v.id === d.currentVersionId)?.number ?? null,
      };
    });
    return NextResponse.json(result);
  } catch (error) {
    console.error("Failed to fetch design systems:", error);
    return NextResponse.json({ error: "Failed to fetch design systems" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!(await getAdminUserId())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const brandName = String(body.brandName ?? "").trim();
    const slug = slugify(String(body.slug || brandName));
    const language: BudgetLanguage = body.language === "en" ? "en" : "es";

    if (!brandName) return NextResponse.json({ error: "Brand name is required" }, { status: 400 });
    if (!SLUG_PATTERN.test(slug) || slug.length > SLUG_MAX_LENGTH) {
      return NextResponse.json({ error: "The address can only use letters, numbers and dashes" }, { status: 400 });
    }
    const [taken] = await db.select({ id: designSystems.id }).from(designSystems).where(eq(designSystems.slug, slug));
    if (taken) return NextResponse.json({ error: `/ds/${slug} is already used by another design system` }, { status: 409 });

    const [created] = await db.insert(designSystems).values({ brandName, slug, language }).returning();
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    console.error("Failed to create design system:", error);
    return NextResponse.json({ error: "Failed to create design system" }, { status: 500 });
  }
}
