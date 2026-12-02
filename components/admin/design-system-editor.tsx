"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Copy, ExternalLink, Loader2, Lock, Trash2 } from "lucide-react";
import type { BudgetLanguage, DesignSystem, DesignSystemVersion } from "@/db/schema";
import {
  designSystemBasePath,
  exportCommand,
  formatBytes,
  versionLabel,
  type DesignSystemWithVersions,
} from "@/lib/design-systems";
import { DesignSystemSharePanel } from "./share-panel";
import { DesignSystemUpload } from "./design-system-upload";

export async function fetchDesignSystem(id: number): Promise<DesignSystemWithVersions> {
  const res = await fetch(`/api/design-systems/${id}`);
  if (!res.ok) throw new Error("Failed to fetch design system");
  return res.json();
}

async function send<T>(url: string, method: "PATCH" | "DELETE", data?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: data ? { "Content-Type": "application/json" } : undefined,
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Something went wrong");
  return res.json();
}

const inputClass =
  "w-full px-3 py-2 bg-background border border-border focus:outline-none focus:ring-1 focus:ring-foreground/20";
const labelClass = "block text-sm font-medium text-muted-foreground mb-1.5";

function formatDate(value: string | Date | null) {
  if (!value) return "";
  return new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function DesignSystemEditor({ designSystem }: { designSystem: DesignSystemWithVersions }) {
  const queryClient = useQueryClient();
  const queryKey = ["design-system", String(designSystem.id)];
  const api = `/api/design-systems/${designSystem.id}`;
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const cache = (saved: Partial<DesignSystem>) =>
    queryClient.setQueryData<DesignSystemWithVersions>(queryKey, (prev) => (prev ? { ...prev, ...saved } : prev));

  const [formData, setFormData] = useState({
    brandName: designSystem.brandName,
    slug: designSystem.slug,
    language: designSystem.language,
    internalNotes: designSystem.internalNotes ?? "",
  });
  const [copied, setCopied] = useState(false);

  const saveMutation = useMutation({
    mutationFn: () => send<DesignSystem>(api, "PATCH", formData),
    onSuccess: (saved) => {
      cache(saved);
      queryClient.invalidateQueries({ queryKey: ["design-systems"] });
    },
  });
  const showMutation = useMutation({
    mutationFn: (versionId: number) => send<DesignSystem>(api, "PATCH", { currentVersionId: versionId }),
    onSuccess: cache,
  });
  const deleteVersionMutation = useMutation({
    mutationFn: (versionId: number) => send(`${api}/versions/${versionId}`, "DELETE"),
    onSuccess: refresh,
  });

  const versions = [...designSystem.versions].reverse();
  const nextNumber = (designSystem.versions.at(-1)?.number ?? 0) + 1;
  const slugLocked = designSystem.versions.length > 0;
  const dirty =
    formData.brandName !== designSystem.brandName ||
    formData.slug !== designSystem.slug ||
    formData.language !== designSystem.language ||
    formData.internalNotes !== (designSystem.internalNotes ?? "");
  const current = designSystem.versions.find((v) => v.id === designSystem.currentVersionId);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-4">
        <Link href="/admin/design-systems" className="p-2 hover:bg-muted transition-colors">
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold tracking-tight truncate">{designSystem.brandName}</h1>
          <p className="text-sm text-muted-foreground">
            {designSystemBasePath(designSystem.slug)}
            {current ? ` · client sees ${versionLabel(current.number)}` : " · nothing uploaded yet"}
          </p>
        </div>
        {current && (
          <a
            href={`${api}/preview`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2 border border-border hover:bg-muted transition-colors"
          >
            <ExternalLink className="h-4 w-4" />
            Preview
          </a>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        {/* Versions */}
        <div className="space-y-6">
          <DesignSystemUpload
            designSystemId={designSystem.id}
            slug={designSystem.slug}
            nextNumber={nextNumber}
            onChanged={refresh}
          />

          <div className="space-y-3">
            <h2 className="font-semibold">Versions</h2>
            {!versions.length && <p className="text-sm text-muted-foreground">No versions yet.</p>}
            {versions.map((version) => (
              <VersionRow
                key={version.id}
                version={version}
                api={api}
                isCurrent={version.id === designSystem.currentVersionId}
                onShow={() => showMutation.mutate(version.id)}
                onDelete={() => {
                  const warning =
                    version.id === designSystem.currentVersionId
                      ? ` The client is seeing it; they'll see the newest other version instead.`
                      : "";
                  if (confirm(`Delete ${versionLabel(version.number)} and its files?${warning}`)) {
                    deleteVersionMutation.mutate(version.id);
                  }
                }}
                busy={showMutation.isPending || deleteVersionMutation.isPending}
              />
            ))}
            {(showMutation.isError || deleteVersionMutation.isError) && (
              <p className="text-sm text-destructive">
                {(showMutation.error ?? deleteVersionMutation.error)?.message}
              </p>
            )}
          </div>
        </div>

        {/* Link and details */}
        <div className="space-y-6">
          <DesignSystemSharePanel designSystem={designSystem} onUpdated={cache} />

          <div className="space-y-5 p-6 border border-border">
            <h2 className="font-semibold">Details</h2>
            <div>
              <label className={labelClass}>Brand</label>
              <input
                value={formData.brandName}
                onChange={(e) => setFormData((prev) => ({ ...prev, brandName: e.target.value }))}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Address</label>
              <div className="flex items-center border border-border">
                <span className="pl-3 text-muted-foreground text-sm">/ds/</span>
                <input
                  value={formData.slug}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") }))
                  }
                  disabled={slugLocked}
                  className="w-full px-1 py-2 bg-background focus:outline-none disabled:opacity-60"
                />
                {slugLocked && <Lock className="h-4 w-4 mr-3 text-muted-foreground shrink-0" />}
              </div>
              {slugLocked && (
                <p className="text-xs text-muted-foreground mt-1.5">Fixed: the uploaded exports are built for this address.</p>
              )}
            </div>
            <div>
              <label className={labelClass}>Language of the PIN screen</label>
              <select
                value={formData.language}
                onChange={(e) => setFormData((prev) => ({ ...prev, language: e.target.value as BudgetLanguage }))}
                className={inputClass}
              >
                <option value="es">Español</option>
                <option value="en">English</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Internal notes</label>
              <textarea
                value={formData.internalNotes}
                onChange={(e) => setFormData((prev) => ({ ...prev, internalNotes: e.target.value }))}
                rows={3}
                className={inputClass}
                placeholder="Only you see this"
              />
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => saveMutation.mutate()}
                disabled={!dirty || saveMutation.isPending}
                className="inline-flex items-center gap-2 px-4 py-2 bg-foreground text-background hover:bg-foreground/90 transition-colors disabled:opacity-50"
              >
                {saveMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Save
              </button>
              {saveMutation.isError && <p className="text-sm text-destructive">{saveMutation.error.message}</p>}
            </div>
          </div>

          <div className="space-y-3 p-6 border border-border">
            <h2 className="font-semibold">How to export</h2>
            <p className="text-sm text-muted-foreground">
              The site is uploaded as plain files built for {designSystemBasePath(designSystem.slug)}. Images and links in
              the project must include that prefix (next/link does it by itself).
            </p>
            <div className="flex gap-2">
              <code className="flex-1 min-w-0 px-3 py-2 bg-muted/30 border border-border text-xs break-all">
                {exportCommand(designSystem.slug)}
              </code>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(exportCommand(designSystem.slug));
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="px-3 border border-border hover:bg-muted transition-colors"
                title="Copy"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function VersionRow({
  version,
  api,
  isCurrent,
  onShow,
  onDelete,
  busy,
}: {
  version: DesignSystemVersion;
  api: string;
  isCurrent: boolean;
  onShow: () => void;
  onDelete: () => void;
  busy: boolean;
}) {
  const ready = version.status === "ready";
  return (
    <div className={`flex flex-wrap items-center gap-4 p-4 border ${isCurrent ? "border-foreground/40" : "border-border"}`}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium">{versionLabel(version.number)}</span>
          {isCurrent && <span className="px-1.5 py-0.5 bg-green-500/10 text-green-400 text-xs">Client sees this</span>}
          {!ready && <span className="px-1.5 py-0.5 bg-orange-500/10 text-orange-400 text-xs">Upload incomplete</span>}
        </div>
        <p className="text-sm text-muted-foreground mt-0.5">
          {ready ? `${version.files.length} files · ${formatBytes(version.totalBytes)} · ` : ""}
          {formatDate(version.createdAt)}
          {version.note ? ` · ${version.note}` : ""}
        </p>
      </div>
      <div className="flex items-center gap-1">
        {ready && !isCurrent && (
          <button
            type="button"
            onClick={onShow}
            disabled={busy}
            className="px-3 py-1.5 text-sm border border-border hover:bg-muted transition-colors disabled:opacity-50"
          >
            Show to client
          </button>
        )}
        {ready && (
          <a
            href={`${api}/preview?version=${version.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="p-2 text-muted-foreground hover:text-foreground transition-colors"
            title="Preview this version"
          >
            <ExternalLink className="h-4 w-4" />
          </a>
        )}
        <button
          type="button"
          onClick={onDelete}
          disabled={busy}
          className="p-2 text-muted-foreground hover:text-destructive transition-colors disabled:opacity-50"
          title="Delete"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
