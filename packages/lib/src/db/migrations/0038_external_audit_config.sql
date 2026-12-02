ALTER TABLE "external_audits" ADD COLUMN "platforms" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "external_audits" ADD COLUMN "runs_per_prompt" integer DEFAULT 1 NOT NULL;