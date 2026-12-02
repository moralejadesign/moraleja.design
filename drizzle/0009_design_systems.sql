CREATE TABLE "design_systems" (
	"id" serial PRIMARY KEY NOT NULL,
	"brand_name" varchar(255) NOT NULL,
	"slug" varchar(64) NOT NULL,
	"language" varchar(2) DEFAULT 'es' NOT NULL,
	"current_version_id" integer,
	"internal_notes" text,
	"share_token" varchar(64),
	"share_pin" varchar(12),
	"share_enabled" boolean DEFAULT false NOT NULL,
	"share_failed_attempts" integer DEFAULT 0 NOT NULL,
	"share_locked_until" timestamp,
	"share_view_count" integer DEFAULT 0 NOT NULL,
	"share_last_viewed_at" timestamp,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "design_systems_slug_unique" UNIQUE("slug"),
	CONSTRAINT "design_systems_share_token_unique" UNIQUE("share_token")
);
--> statement-breakpoint
CREATE TABLE "design_system_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"design_system_id" integer NOT NULL REFERENCES "design_systems"("id") ON DELETE cascade,
	"number" integer NOT NULL,
	"note" text,
	"status" varchar(12) DEFAULT 'uploading' NOT NULL,
	"folder" varchar(255) NOT NULL,
	"base_url" text,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"total_bytes" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "design_system_versions_ds_idx" ON "design_system_versions" ("design_system_id");
