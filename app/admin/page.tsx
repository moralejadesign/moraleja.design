import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import { FolderOpen, Settings, BarChart3, ShoppingBag, FlaskConical, Receipt, ClipboardList, Presentation, Palette } from "lucide-react";

export default async function AdminPage() {
  const { userId } = await auth();

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight mb-2">Dashboard</h1>
      <p className="text-muted-foreground mb-8">
        Welcome back! Manage your portfolio content.
      </p>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Link
          href="/admin/projects"
          className="group p-6 border border-border hover:border-foreground/30 transition-colors"
        >
          <FolderOpen className="h-8 w-8 mb-3 text-muted-foreground group-hover:text-foreground transition-colors" />
          <h2 className="font-semibold mb-1">Projects</h2>
          <p className="text-sm text-muted-foreground">
            Create and manage portfolio projects
          </p>
        </Link>

        <Link
          href="/admin/shop"
          className="group p-6 border border-border hover:border-foreground/30 transition-colors"
        >
          <ShoppingBag className="h-8 w-8 mb-3 text-muted-foreground group-hover:text-foreground transition-colors" />
          <h2 className="font-semibold mb-1">Shop</h2>
          <p className="text-sm text-muted-foreground">
            Manage wallpapers and digital products
          </p>
        </Link>

        <Link
          href="/admin/lab"
          className="group p-6 border border-border hover:border-foreground/30 transition-colors"
        >
          <FlaskConical className="h-8 w-8 mb-3 text-muted-foreground group-hover:text-foreground transition-colors" />
          <h2 className="font-semibold mb-1">Lab</h2>
          <p className="text-sm text-muted-foreground">
            Manage AI tool experiments and projects
          </p>
        </Link>

        <Link
          href="/admin/budgets"
          className="group p-6 border border-border hover:border-foreground/30 transition-colors"
        >
          <Receipt className="h-8 w-8 mb-3 text-muted-foreground group-hover:text-foreground transition-colors" />
          <h2 className="font-semibold mb-1">Budgets</h2>
          <p className="text-sm text-muted-foreground">
            Create private client budgets and export them as PDF
          </p>
        </Link>

        <Link
          href="/admin/briefings"
          className="group p-6 border border-border hover:border-foreground/30 transition-colors"
        >
          <ClipboardList className="h-8 w-8 mb-3 text-muted-foreground group-hover:text-foreground transition-colors" />
          <h2 className="font-semibold mb-1">Briefings</h2>
          <p className="text-sm text-muted-foreground">
            Send clients a questionnaire and turn the answers into a brief
          </p>
        </Link>

        <Link
          href="/admin/proposals"
          className="group p-6 border border-border hover:border-foreground/30 transition-colors"
        >
          <Presentation className="h-8 w-8 mb-3 text-muted-foreground group-hover:text-foreground transition-colors" />
          <h2 className="font-semibold mb-1">Proposals</h2>
          <p className="text-sm text-muted-foreground">
            Share brand presentations and collect the client&apos;s comments
          </p>
        </Link>

        <Link
          href="/admin/design-systems"
          className="group p-6 border border-border hover:border-foreground/30 transition-colors"
        >
          <Palette className="h-8 w-8 mb-3 text-muted-foreground group-hover:text-foreground transition-colors" />
          <h2 className="font-semibold mb-1">Design Systems</h2>
          <p className="text-sm text-muted-foreground">
            Present each brand&apos;s design system to the client through a private link
          </p>
        </Link>

        <div className="p-6 border border-border opacity-50 cursor-not-allowed">
          <Settings className="h-8 w-8 mb-3 text-muted-foreground" />
          <h2 className="font-semibold mb-1">Settings</h2>
          <p className="text-sm text-muted-foreground">Coming soon</p>
        </div>

        <div className="p-6 border border-border opacity-50 cursor-not-allowed">
          <BarChart3 className="h-8 w-8 mb-3 text-muted-foreground" />
          <h2 className="font-semibold mb-1">Analytics</h2>
          <p className="text-sm text-muted-foreground">Coming soon</p>
        </div>
      </div>
    </div>
  );
}
