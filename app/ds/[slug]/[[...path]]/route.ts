import { cookies } from "next/headers";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { designSystemVersions, designSystems, type DesignSystem } from "@/db/schema";
import { clientCookie, clientHasAccess, previewCookie, readPreview } from "@/lib/design-system-data";
import { DS_COPY } from "@/lib/design-systems";

// Serves an uploaded design system export (plain files in Blob) at /ds/{slug}/…, only to a browser
// that entered the PIN at /s/{token} or to you through Preview. The export is built with this
// base path, so its own links and assets all point back here.

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  pdf: "application/pdf",
  zip: "application/zip",
  webmanifest: "application/manifest+json",
};

const extension = (path: string) => path.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? "";

/** The export's file for a URL path: exact file, then page.html, then page/index.html. */
function resolveFile(files: Set<string>, path: string) {
  const candidates = path ? [path, `${path}.html`, `${path}/index.html`] : ["index.html"];
  return candidates.find((c) => files.has(c)) ?? null;
}

/** Which version this browser may open: your preview first, then the client's PIN. */
async function versionFor(designSystem: DesignSystem) {
  const jar = await cookies();
  const previewId = readPreview(designSystem.slug, jar.get(previewCookie(designSystem.slug))?.value);
  if (previewId) return previewId;
  if (designSystem.shareToken && clientHasAccess(designSystem, jar.get(clientCookie(designSystem))?.value)) {
    return designSystem.currentVersionId;
  }
  return undefined;
}

function message(designSystem: DesignSystem | null, kind: "noAccess" | "empty", status: number) {
  const copy = DS_COPY[designSystem?.language ?? "es"];
  const title = kind === "noAccess" ? copy.noAccess : copy.empty;
  const help = kind === "noAccess" ? copy.noAccessHelp : "";
  const html = `<!doctype html><html lang="${designSystem?.language ?? "es"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0a0a;color:#fff;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><img src="/budgets/studio-logo.svg" alt="Moraleja Studio" width="88" style="margin-bottom:40px"><p style="font-size:11px;letter-spacing:.3em;text-transform:uppercase;opacity:.7;margin:0">${title}</p>${help ? `<p style="font-size:14px;opacity:.5;margin-top:16px">${help}</p>` : ""}</div></body></html>`;
  return new Response(html, {
    status,
    headers: { "Content-Type": TYPES.html, "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" },
  });
}

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

export async function GET(request: Request, { params }: { params: Promise<{ slug: string; path?: string[] }> }) {
  const { slug, path: segments = [] } = await params;
  const path = segments.map((s) => decodeURIComponent(s)).join("/");
  const wantsPage = !extension(path) || extension(path) === "html";

  const [designSystem] = await db.select().from(designSystems).where(eq(designSystems.slug, slug));
  if (!designSystem) return notFound();

  const versionId = await versionFor(designSystem);
  if (versionId === undefined) return wantsPage ? message(designSystem, "noAccess", 403) : notFound();
  if (versionId === null) return wantsPage ? message(designSystem, "empty", 404) : notFound();

  const [version] = await db
    .select()
    .from(designSystemVersions)
    .where(
      and(
        eq(designSystemVersions.id, versionId),
        eq(designSystemVersions.designSystemId, designSystem.id),
        eq(designSystemVersions.status, "ready")
      )
    );
  if (!version?.baseUrl) return wantsPage ? message(designSystem, "empty", 404) : notFound();

  const files = new Set(version.files);
  let file = resolveFile(files, path);
  let status = 200;
  if (!file) {
    if (!wantsPage || !files.has("404.html")) return notFound();
    file = "404.html";
    status = 404;
  }

  // Pass Range through so videos can seek (Safari needs it to play at all)
  const range = request.headers.get("range");
  const upstream = await fetch(new URL(file.split("/").map(encodeURIComponent).join("/"), version.baseUrl), {
    headers: range ? { range } : undefined,
    cache: "no-store",
  });
  if (!upstream.ok && upstream.status !== 206) {
    console.error(`[Design System] ${slug}/${file}: Blob answered ${upstream.status}`);
    return notFound();
  }

  const headers = new Headers({
    "Content-Type": TYPES[extension(file)] ?? upstream.headers.get("content-type") ?? "application/octet-stream",
    // Hashed build files never change; everything else may change with the next version
    "Cache-Control": file.startsWith("_next/static/") ? "private, max-age=31536000, immutable" : "private, no-cache",
    "X-Robots-Tag": "noindex",
    "Accept-Ranges": "bytes",
  });
  for (const name of ["content-length", "content-range", "etag", "last-modified"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status === 206 ? 206 : status, headers });
}
