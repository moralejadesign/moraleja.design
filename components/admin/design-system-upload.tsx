"use client";

import { useRef, useState } from "react";
import { upload } from "@vercel/blob/client";
import { AlertTriangle, FolderUp, Loader2, Upload, X } from "lucide-react";
import type { DesignSystemVersion } from "@/db/schema";
import {
  DS_IGNORED_FILES,
  DS_MAX_FILES,
  DS_MAX_FILE_MB,
  designSystemBasePath,
  exportCommand,
  formatBytes,
  versionLabel,
} from "@/lib/design-systems";

type Picked = { path: string; file: File };
type Inspection = { files: Picked[]; totalBytes: number; error: string | null; warnings: string[] };

const UPLOAD_CONCURRENCY = 6;
const UPLOAD_ATTEMPTS = 3;
const MULTIPART_FROM_BYTES = 20 * 1024 * 1024;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Checks the picked folder before anything is uploaded: is it an export, built for this address? */
async function inspect(list: FileList, slug: string): Promise<Inspection> {
  const files = Array.from(list)
    // webkitRelativePath is "out/colors.html"; the picked folder's own name is dropped
    .map((file) => ({ file, path: file.webkitRelativePath.split("/").slice(1).join("/") || file.name }))
    .filter((p) => p.path && !DS_IGNORED_FILES.test(p.path));
  const totalBytes = files.reduce((sum, p) => sum + p.file.size, 0);
  const result = (error: string | null, warnings: string[] = []) => ({ files, totalBytes, error, warnings });

  const index = files.find((p) => p.path === "index.html");
  if (!index) {
    const nested = files.find((p) => /^[^/]+\/index\.html$/.test(p.path));
    return result(
      nested
        ? `index.html is inside ${nested.path.split("/")[0]}/. Pick that folder itself.`
        : "This folder has no index.html. Pick the out/ folder that npm run export creates."
    );
  }
  if (files.length > DS_MAX_FILES) return result(`Too many files (${files.length}); the limit is ${DS_MAX_FILES}.`);
  const big = files.find((p) => p.file.size > DS_MAX_FILE_MB * 1024 * 1024);
  if (big) return result(`${big.path} is over ${DS_MAX_FILE_MB} MB.`);

  // A Next.js export names its base path in every script tag
  const expected = designSystemBasePath(slug);
  const html = await index.file.text();
  const builtFor = html.match(/(?:src|href)="([^"]*?)\/_next\/static\//)?.[1];
  const warnings: string[] = [];
  if (builtFor === undefined) {
    warnings.push("Couldn't find the build's scripts in index.html. If this isn't a Next.js export, links must be relative or start with " + expected + ".");
  } else if (builtFor !== expected) {
    return result(
      `This export was built for ${builtFor || "/"}, but this design system lives at ${expected}. Build it again with: ${exportCommand(slug)}`
    );
  }

  // Files from public/ referenced without the base path don't load (e.g. src="/brand/logo.svg")
  const folders = [...new Set(files.filter((p) => p.path.includes("/")).map((p) => p.path.split("/")[0]))].filter(
    (f) => f !== "_next"
  );
  if (folders.length) {
    const pattern = new RegExp(`(?:src|href)="/(?:${folders.map(escapeRegExp).join("|")})/|url\\(["']?/(?:${folders.map(escapeRegExp).join("|")})/`);
    const offenders: string[] = [];
    for (const p of files) {
      if (!/\.(html|css)$/.test(p.path) || p.file.size > 2 * 1024 * 1024) continue;
      if (pattern.test(await p.file.text())) offenders.push(p.path);
    }
    if (offenders.length) {
      warnings.push(
        `${offenders.length} ${offenders.length === 1 ? "file points" : "files point"} to files without ${expected} in front, so those images or links won't load: ${offenders.slice(0, 4).join(", ")}${offenders.length > 4 ? "…" : ""}`
      );
    }
  }
  return result(null, warnings);
}

async function runPool<T>(items: T[], limit: number, task: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await task(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

async function uploadFile(folder: string, picked: Picked) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await upload(`${folder}${picked.path}`, picked.file, {
        access: "public",
        handleUploadUrl: "/api/design-systems/upload",
        multipart: picked.file.size > MULTIPART_FROM_BYTES,
      });
    } catch (error) {
      if (attempt >= UPLOAD_ATTEMPTS) throw new Error(`${picked.path}: ${(error as Error).message}`);
    }
  }
}

/** Pick the exported folder, check it, upload every file into a new version. */
export function DesignSystemUpload({
  designSystemId,
  slug,
  nextNumber,
  onChanged,
}: {
  designSystemId: number;
  slug: string;
  nextNumber: number;
  /** After an upload finishes or stops halfway, so the version list refreshes. */
  onChanged: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [checking, setChecking] = useState(false);
  const [picked, setPicked] = useState<Inspection | null>(null);
  const [note, setNote] = useState("");
  const [progress, setProgress] = useState<{ done: number; total: number; bytes: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setPicked(null);
    setNote("");
    setProgress(null);
    if (inputRef.current) inputRef.current.value = "";
  };

  async function start() {
    if (!picked || picked.error) return;
    setError(null);
    setProgress({ done: 0, total: picked.files.length, bytes: 0 });
    try {
      const res = await fetch(`/api/design-systems/${designSystemId}/versions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
      if (!res.ok) throw new Error("Couldn't start the version");
      const version = (await res.json()) as DesignSystemVersion;

      let baseUrl = "";
      await runPool(picked.files, UPLOAD_CONCURRENCY, async (p) => {
        const blob = await uploadFile(version.folder, p);
        baseUrl ||= new URL(`/${version.folder}`, blob.url).toString();
        setProgress((prev) => prev && { ...prev, done: prev.done + 1, bytes: prev.bytes + p.file.size });
      });

      const finish = await fetch(`/api/design-systems/${designSystemId}/versions/${version.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl, files: picked.files.map((p) => p.path), totalBytes: picked.totalBytes }),
      });
      if (!finish.ok) throw new Error((await finish.json().catch(() => ({}))).error ?? "Couldn't finish the version");
      reset();
      onChanged();
    } catch (err) {
      setError(`Upload stopped: ${(err as Error).message}. The incomplete version can be deleted from the list.`);
      setProgress(null);
      onChanged();
    }
  }

  const uploading = progress !== null;

  return (
    <div className="space-y-4 p-6 border border-border">
      <div>
        <h2 className="font-semibold">Upload {versionLabel(nextNumber)}</h2>
        <p className="text-sm text-muted-foreground mt-1">
          In the design system project run <code className="px-1 bg-muted text-foreground">{exportCommand(slug)}</code>, then
          pick the <code className="px-1 bg-muted text-foreground">out</code> folder it creates.
        </p>
      </div>

      <input
        ref={inputRef}
        type="file"
        className="hidden"
        // Lets the browser pick a whole folder
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        multiple
        onChange={async (e) => {
          if (!e.target.files?.length) return;
          setChecking(true);
          setError(null);
          setPicked(await inspect(e.target.files, slug));
          setChecking(false);
        }}
      />

      {!picked && (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={checking}
          className="w-full flex flex-col items-center gap-2 py-10 border border-dashed border-border hover:border-foreground/40 hover:bg-muted/30 transition-colors disabled:opacity-60"
        >
          {checking ? <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /> : <FolderUp className="h-6 w-6 text-muted-foreground" />}
          <span className="text-sm">{checking ? "Checking the export…" : "Choose the out folder"}</span>
        </button>
      )}

      {picked && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 p-3 bg-muted/30 border border-border text-sm">
            <span>
              {picked.files.length} files · {formatBytes(picked.totalBytes)}
            </span>
            {!uploading && (
              <button type="button" onClick={reset} className="text-muted-foreground hover:text-foreground" title="Pick another folder">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {picked.error && (
            <p className="flex gap-2 p-3 bg-red-500/10 text-sm text-red-400">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span className="break-words min-w-0">{picked.error}</span>
            </p>
          )}
          {picked.warnings.map((warning) => (
            <p key={warning} className="flex gap-2 p-3 bg-amber-500/10 text-sm text-amber-400">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span className="break-words min-w-0">{warning}</span>
            </p>
          ))}

          {!picked.error && (
            <>
              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1.5">What changed (optional, only for you)</label>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  disabled={uploading}
                  placeholder="New icon set, darker surfaces…"
                  className="w-full px-3 py-2 bg-background border border-border focus:outline-none focus:ring-1 focus:ring-foreground/20"
                />
              </div>

              {progress ? (
                <div className="space-y-2">
                  <div className="h-1.5 bg-muted overflow-hidden">
                    <div
                      className="h-full bg-foreground transition-[width]"
                      style={{ width: `${(progress.bytes / Math.max(1, picked.totalBytes)) * 100}%` }}
                    />
                  </div>
                  <p className="text-sm text-muted-foreground tabular-nums">
                    Uploading {progress.done} / {progress.total} files · {formatBytes(progress.bytes)} of {formatBytes(picked.totalBytes)}
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={start}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-foreground text-background hover:bg-foreground/90 transition-colors"
                >
                  <Upload className="h-4 w-4" />
                  Upload {versionLabel(nextNumber)}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
