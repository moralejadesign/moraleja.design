"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react";
import type { BudgetLanguage, DesignSystem } from "@/db/schema";
import { slugify } from "@/lib/design-systems";

type NewDesignSystemInput = { brandName: string; slug: string; language: BudgetLanguage };

async function createDesignSystem(data: NewDesignSystemInput): Promise<DesignSystem> {
  const res = await fetch("/api/design-systems", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Failed to create design system");
  return res.json();
}

const inputClass =
  "w-full px-3 py-2 bg-background border border-border focus:outline-none focus:ring-1 focus:ring-foreground/20";

export function NewDesignSystemForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState<NewDesignSystemInput>({ brandName: "", slug: "", language: "es" });
  // The address follows the name until you edit it yourself
  const [slugEdited, setSlugEdited] = useState(false);

  const createMutation = useMutation({
    mutationFn: createDesignSystem,
    onSuccess: (designSystem) => {
      queryClient.invalidateQueries({ queryKey: ["design-systems"] });
      router.push(`/admin/design-systems/${designSystem.id}`);
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        createMutation.mutate(formData);
      }}
      className="max-w-xl space-y-8"
    >
      <div className="flex items-center gap-4">
        <Link href="/admin/design-systems" className="p-2 hover:bg-muted transition-colors">
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">New Design System</h1>
      </div>

      <div className="space-y-6 p-6 border border-border">
        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-1.5">Brand</label>
          <input
            type="text"
            value={formData.brandName}
            onChange={(e) =>
              setFormData((prev) => ({
                ...prev,
                brandName: e.target.value,
                slug: slugEdited ? prev.slug : slugify(e.target.value),
              }))
            }
            placeholder="Home Game, Nudo, Indigho…"
            className={inputClass}
            autoFocus
            required
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-1.5">Address</label>
          <div className="flex items-center border border-border focus-within:ring-1 focus-within:ring-foreground/20">
            <span className="pl-3 text-muted-foreground text-sm">moraleja.design/ds/</span>
            <input
              type="text"
              value={formData.slug}
              onChange={(e) => {
                setSlugEdited(true);
                setFormData((prev) => ({ ...prev, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") }));
              }}
              placeholder="homegame"
              className="w-full px-1 py-2 bg-background focus:outline-none"
              required
            />
          </div>
          <p className="text-xs text-muted-foreground mt-1.5">
            The export is built for this address, so it can&apos;t change after the first upload. The client
            opens it through a private link with a PIN, not this address directly.
          </p>
        </div>
        <div>
          <span className="block text-sm font-medium text-muted-foreground mb-1.5">Language of the PIN screen</span>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { value: "es", label: "Español" },
                { value: "en", label: "English" },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setFormData((prev) => ({ ...prev, language: option.value }))}
                className={`p-3 text-left border transition-colors ${
                  formData.language === option.value
                    ? "border-foreground bg-muted/50"
                    : "border-border hover:border-foreground/30"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {createMutation.isError && <p className="text-sm text-destructive">{createMutation.error.message}</p>}

      <button
        type="submit"
        disabled={createMutation.isPending || !formData.brandName.trim() || !formData.slug}
        className="inline-flex items-center gap-2 px-4 py-2 bg-foreground text-background hover:bg-foreground/90 transition-colors disabled:opacity-50"
      >
        {createMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
        Create and upload
      </button>
    </form>
  );
}
