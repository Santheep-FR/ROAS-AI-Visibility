CREATE TABLE "client_brand" (
	"client_id" uuid NOT NULL,
	"brand_id" text NOT NULL,
	CONSTRAINT "client_brand_pk" PRIMARY KEY("client_id","brand_id")
);
--> statement-breakpoint
ALTER TABLE "client_brand" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "client" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "client_token_hash_is_sha256_hex" CHECK ("client"."token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "client" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "client_brand" ADD CONSTRAINT "client_brand_client_id_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."client"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_brand" ADD CONSTRAINT "client_brand_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client" ADD CONSTRAINT "client_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "client_brand_brand_id_idx" ON "client_brand" USING btree ("brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "client_token_hash_idx" ON "client" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "client_organization_id_idx" ON "client" USING btree ("organization_id");