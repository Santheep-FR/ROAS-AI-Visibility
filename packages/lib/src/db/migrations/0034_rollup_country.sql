ALTER TABLE "rollup_citation_urls" DROP CONSTRAINT "rollup_citation_urls_pk";--> statement-breakpoint
ALTER TABLE "rollup_competitor_mentions" DROP CONSTRAINT "rollup_competitor_mentions_pk";--> statement-breakpoint
ALTER TABLE "rollup_prompt_runs" DROP CONSTRAINT "rollup_prompt_runs_pk";--> statement-breakpoint
ALTER TABLE "rollup_sentiment_quotes" DROP CONSTRAINT "rollup_sentiment_quotes_pk";--> statement-breakpoint
ALTER TABLE "rollup_web_queries" DROP CONSTRAINT "rollup_web_queries_pk";--> statement-breakpoint
ALTER TABLE "rollup_citation_urls" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "rollup_competitor_mentions" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "rollup_prompt_runs" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "rollup_sentiment_quotes" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "rollup_web_queries" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "rollup_citation_urls" ADD CONSTRAINT "rollup_citation_urls_pk" UNIQUE NULLS NOT DISTINCT("brand_id","bucket","prompt_id","model","provider","web_search_enabled","country","page_id");--> statement-breakpoint
ALTER TABLE "rollup_competitor_mentions" ADD CONSTRAINT "rollup_competitor_mentions_pk" UNIQUE NULLS NOT DISTINCT("brand_id","bucket","prompt_id","model","provider","web_search_enabled","country","competitor_name");--> statement-breakpoint
ALTER TABLE "rollup_prompt_runs" ADD CONSTRAINT "rollup_prompt_runs_pk" UNIQUE NULLS NOT DISTINCT("brand_id","bucket","prompt_id","model","provider","web_search_enabled","country");--> statement-breakpoint
ALTER TABLE "rollup_sentiment_quotes" ADD CONSTRAINT "rollup_sentiment_quotes_pk" UNIQUE NULLS NOT DISTINCT("brand_id","bucket","prompt_id","model","provider","web_search_enabled","country","sentiment");--> statement-breakpoint
ALTER TABLE "rollup_web_queries" ADD CONSTRAINT "rollup_web_queries_pk" UNIQUE NULLS NOT DISTINCT("brand_id","bucket","prompt_id","model","provider","web_search_enabled","country","query");