import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { designSystemVersions } from "@/db/schema";
import { getAdminUserId } from "@/lib/admin-auth";
import { DS_MAX_FILE_MB } from "@/lib/design-systems";

/** Upload tokens for the files of a design system export, only into a version that is still uploading. */
export async function POST(request: Request) {
  const body = (await request.json()) as HandleUploadBody;

  try {
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!(await getAdminUserId())) throw new Error("Unauthorized");

        // design-systems/{id}/{random}/{path inside the export}
        const match = pathname.match(/^(design-systems\/(\d+)\/[A-Za-z0-9_-]+\/)(.+)$/);
        if (!match || match[3].split("/").some((p) => !p || p === "." || p === "..")) {
          throw new Error("Invalid path");
        }
        const [version] = await db
          .select({ id: designSystemVersions.id })
          .from(designSystemVersions)
          .where(
            and(
              eq(designSystemVersions.folder, match[1]),
              eq(designSystemVersions.designSystemId, Number(match[2])),
              eq(designSystemVersions.status, "uploading")
            )
          );
        if (!version) throw new Error("This version is not accepting files");

        return {
          maximumSizeInBytes: DS_MAX_FILE_MB * 1024 * 1024,
          // The folder already has a random part; file names must stay as the site expects them
          addRandomSuffix: false,
          // A retried upload replaces the half-finished file
          allowOverwrite: true,
        };
      },
    });
    return NextResponse.json(jsonResponse);
  } catch (error) {
    console.error("[Design System Upload] Error:", error);
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
