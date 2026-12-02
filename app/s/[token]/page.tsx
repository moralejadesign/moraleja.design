import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { after } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { designSystems } from "@/db/schema";
import { authorizedByToken, findDesignSystemByToken } from "@/lib/design-system-data";
import { designSystemBasePath } from "@/lib/design-systems";
import { PinForm } from "@/components/pin-form";
import { verifyPin } from "./actions";

export const metadata: Metadata = {
  title: "Design System",
  robots: { index: false, follow: false },
};

export default function SharedDesignSystemPage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <main className="min-h-dvh bg-[#0a0a0a] text-white">
      <Suspense fallback={null}>
        <SharedDesignSystem params={params} />
      </Suspense>
    </main>
  );
}

/** The PIN screen; once entered, the client goes on to the site itself at /ds/{slug}. */
async function SharedDesignSystem({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await findDesignSystemByToken(token);
  if (!found?.sharePin) notFound();

  const designSystem = await authorizedByToken(token);
  if (!designSystem) {
    return <PinForm verify={verifyPin.bind(null, token)} language={found.language} kind="designSystem" />;
  }

  // Count client visits, not your own checks while signed in to the admin
  const { userId } = await auth();
  if (!userId) {
    after(() =>
      db
        .update(designSystems)
        .set({
          shareViewCount: sql`${designSystems.shareViewCount} + 1`,
          shareLastViewedAt: new Date(),
        })
        .where(eq(designSystems.id, designSystem.id))
    );
  }

  redirect(designSystemBasePath(designSystem.slug));
}
