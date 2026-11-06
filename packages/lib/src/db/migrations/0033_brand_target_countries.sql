ALTER TABLE "brands" ADD COLUMN "target_countries" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "prompt_runs" ADD COLUMN "country" text;