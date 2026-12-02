import Link from "next/link";
import { Plus } from "lucide-react";
import { DesignSystemsList } from "@/components/admin/design-systems-list";

export default function DesignSystemsAdminPage() {
  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Design Systems</h1>
          <p className="text-sm text-muted-foreground">
            Each brand&apos;s design system site, shared with the client through a private link and PIN.
          </p>
        </div>
        <Link
          href="/admin/design-systems/new"
          className="inline-flex items-center gap-2 px-4 py-2 bg-foreground text-background hover:bg-foreground/90 transition-colors"
        >
          <Plus className="h-4 w-4" />
          New Design System
        </Link>
      </div>
      <DesignSystemsList />
    </div>
  );
}
