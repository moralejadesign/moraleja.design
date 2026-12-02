"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Pencil, Plus, Trash2 } from "lucide-react";
import { designSystemBasePath, versionLabel, type DesignSystemListItem } from "@/lib/design-systems";

async function fetchDesignSystems(): Promise<DesignSystemListItem[]> {
  const res = await fetch("/api/design-systems");
  if (!res.ok) throw new Error("Failed to fetch design systems");
  return res.json();
}

async function deleteDesignSystem(id: number) {
  const res = await fetch(`/api/design-systems/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Failed to delete design system");
}

export function DesignSystemsList() {
  const queryClient = useQueryClient();
  const { data: items, isLoading, error } = useQuery({ queryKey: ["design-systems"], queryFn: fetchDesignSystems });
  const deleteMutation = useMutation({
    mutationFn: deleteDesignSystem,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["design-systems"] }),
  });

  if (isLoading) {
    return (
      <div className="space-y-2">
        {[...Array(3)].map((_, i) => (
          <div key={i} className="h-16 bg-muted/50 animate-pulse" />
        ))}
      </div>
    );
  }

  if (error) {
    return <div className="text-center py-12 text-muted-foreground">Failed to load design systems. Please try again.</div>;
  }

  if (!items?.length) {
    return (
      <div className="text-center py-12">
        <p className="text-muted-foreground mb-4">No design systems yet</p>
        <Link
          href="/admin/design-systems/new"
          className="inline-flex items-center gap-2 px-4 py-2 bg-foreground text-background hover:bg-foreground/90 transition-colors"
        >
          <Plus className="h-4 w-4" />
          Add your first design system
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {items.map((item) => (
        <div
          key={item.id}
          className="flex items-center gap-4 p-4 border border-border hover:border-foreground/30 transition-colors"
        >
          <Link href={`/admin/design-systems/${item.id}`} className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-medium truncate">{item.brandName}</h3>
              {item.currentVersion && (
                <span className="px-1.5 py-0.5 bg-muted text-muted-foreground text-xs">
                  {versionLabel(item.currentVersion)}
                </span>
              )}
            </div>
            <p className="text-sm text-muted-foreground mt-0.5">
              {designSystemBasePath(item.slug)} · {item.versions} {item.versions === 1 ? "version" : "versions"}
            </p>
          </Link>

          <span
            className={`px-2 py-1 text-xs ${
              item.shareToken && item.shareEnabled ? "bg-green-500/10 text-green-400" : "bg-muted text-muted-foreground"
            }`}
          >
            {item.shareToken && item.shareEnabled ? "Link active" : "Not shared"}
          </span>

          <div className="flex items-center gap-1">
            {item.currentVersionId && (
              <a
                href={`/api/design-systems/${item.id}/preview`}
                target="_blank"
                rel="noopener noreferrer"
                className="p-2 text-muted-foreground hover:text-foreground transition-colors"
                title="Preview what the client sees"
              >
                <ExternalLink className="h-4 w-4" />
              </a>
            )}
            <Link
              href={`/admin/design-systems/${item.id}`}
              className="p-2 text-muted-foreground hover:text-foreground transition-colors"
              title="Edit"
            >
              <Pencil className="h-4 w-4" />
            </Link>
            <button
              onClick={() => {
                if (confirm(`Delete the ${item.brandName} design system with all its versions and files?`)) {
                  deleteMutation.mutate(item.id);
                }
              }}
              disabled={deleteMutation.isPending}
              className="p-2 text-muted-foreground hover:text-destructive transition-colors disabled:opacity-50"
              title="Delete"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
