import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getAdminUserId } from "@/lib/admin-auth";
import { PREVIEW_HOURS, loadDesignSystem, previewCookie, signPreview } from "@/lib/design-system-data";
import { designSystemBasePath } from "@/lib/design-systems";

/**
 * Opens a version as you, without the PIN: sets a short-lived signed cookie for /ds/{slug}
 * and goes there. ?version= picks one; without it, the version the client sees.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getAdminUserId())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const designSystem = await loadDesignSystem(parseInt(id, 10));
  if (!designSystem) return NextResponse.json({ error: "Design system not found" }, { status: 404 });

  const requested = Number(new URL(request.url).searchParams.get("version"));
  const version =
    designSystem.versions.find((v) => v.id === requested && v.status === "ready") ??
    designSystem.versions.find((v) => v.id === designSystem.currentVersionId);
  if (!version) return NextResponse.json({ error: "No version to preview yet" }, { status: 404 });

  const path = designSystemBasePath(designSystem.slug);
  (await cookies()).set(previewCookie(designSystem.slug), signPreview(designSystem.slug, version.id), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path,
    maxAge: PREVIEW_HOURS * 60 * 60,
  });
  return NextResponse.redirect(new URL(path, request.url));
}
