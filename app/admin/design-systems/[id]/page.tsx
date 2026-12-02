"use client";

import { use } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { DesignSystemEditor, fetchDesignSystem } from "@/components/admin/design-system-editor";

export default function EditDesignSystemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);

  const { data: designSystem, isLoading, error } = useQuery({
    queryKey: ["design-system", id],
    queryFn: () => fetchDesignSystem(Number(id)),
    refetchOnWindowFocus: false,
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error || !designSystem) {
    return (
      <div className="text-center py-20">
        <p className="text-muted-foreground">Design system not found</p>
      </div>
    );
  }

  return <DesignSystemEditor designSystem={designSystem} />;
}
