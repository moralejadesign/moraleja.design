"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { designSystems } from "@/db/schema";
import { ACCESS_DAYS, MAX_PIN_ATTEMPTS, PIN_LOCK_MINUTES, pinMatches, signAccess } from "@/lib/budget-share";
import type { PinState } from "@/lib/budget-share-config";
import { clientCookie, findDesignSystemByToken } from "@/lib/design-system-data";

export async function verifyPin(token: string, _prev: PinState, formData: FormData): Promise<PinState> {
  const pin = String(formData.get("pin") ?? "");

  const designSystem = await findDesignSystemByToken(token);
  if (!designSystem?.sharePin) redirect(`/s/${token}`);

  if (designSystem.shareLockedUntil && designSystem.shareLockedUntil > new Date()) {
    return { error: "locked" };
  }

  if (!pinMatches(pin, designSystem.sharePin)) {
    const [updated] = await db
      .update(designSystems)
      .set({ shareFailedAttempts: sql`${designSystems.shareFailedAttempts} + 1` })
      .where(eq(designSystems.id, designSystem.id))
      .returning({ attempts: designSystems.shareFailedAttempts });

    if (updated.attempts >= MAX_PIN_ATTEMPTS) {
      await db
        .update(designSystems)
        .set({
          shareFailedAttempts: 0,
          shareLockedUntil: new Date(Date.now() + PIN_LOCK_MINUTES * 60_000),
        })
        .where(eq(designSystems.id, designSystem.id));
      return { error: "locked" };
    }
    return { error: "wrong", attemptsLeft: MAX_PIN_ATTEMPTS - updated.attempts };
  }

  if (designSystem.shareFailedAttempts > 0) {
    await db.update(designSystems).set({ shareFailedAttempts: 0 }).where(eq(designSystems.id, designSystem.id));
  }

  // Site-wide path: this page and every file under /ds/{slug} check the same cookie
  (await cookies()).set(clientCookie(designSystem), signAccess(token, designSystem.sharePin), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: ACCESS_DAYS * 24 * 60 * 60,
  });
  redirect(`/s/${token}`);
}
