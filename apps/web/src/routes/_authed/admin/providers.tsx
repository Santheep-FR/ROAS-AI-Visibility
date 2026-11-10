/**
 * /admin/providers — read-only view of configured targets and production API examples.
 * The parent /admin layout returns 404 for anyone who is not an instance admin.
 * loadProviderOverview calls requireAdmin() again before reading configuration.
 */

import { createFileRoute } from "@tanstack/react-router";
import { getModelMeta } from "@workspace/config/models";
import { ModelIcon } from "@workspace/ui/brand/model-icon";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { CodeBlock } from "@/components/code-block";
import { formatUsd } from "@/components/platform-picker";
import { pageHead } from "@/lib/route-head";
import { getProviderOverviewFn, type ProviderOverview, type UnconfiguredPlatform } from "@/server/provider-overview";

export const Route = createFileRoute("/_authed/admin/providers")({
	staticData: { crumb: "Providers" },
	loader: () => getProviderOverviewFn(),
	head: pageHead({ description: "Configured provider targets and production API examples." }),
	component: ProviderOverviewPage,
});

function accessLabel(access: "scraped" | "api"): string {
	return access === "scraped" ? "Scraper" : "Direct API";
}

function namesFor(platform: UnconfiguredPlatform, access: "scraped" | "api"): string {
	const names = platform.providers.filter((provider) => provider.access === access).map((provider) => provider.name);
	return names.length > 0 ? names.join(", ") : "—";
}

function ProviderOverviewPage() {
	const overview = Route.useLoaderData() as ProviderOverview;

	return (
		<div className="space-y-8">
			<header className="space-y-1">
				<h1 className="text-3xl font-bold">Providers</h1>
				<p className="max-w-2xl text-muted-foreground">
					Targets this deployment already runs, and platforms that have no target yet. Per-run figures are estimates of
					provider spend.
				</p>
			</header>

			<Card>
				<CardHeader>
					<CardTitle>Configured Targets</CardTitle>
					<CardDescription>Each row is one configured model, provider, and access path.</CardDescription>
				</CardHeader>
				<CardContent>
					{overview.configured.length === 0 ? (
						<p className="text-sm text-muted-foreground">No targets are configured.</p>
					) : (
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>Platform</TableHead>
									<TableHead>Provider</TableHead>
									<TableHead>Access</TableHead>
									<TableHead>Version</TableHead>
									<TableHead>Web Search</TableHead>
									<TableHead className="text-right">Per-Run Cost</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{overview.configured.map((target) => (
									<TableRow key={`${target.model}:${target.providerId}:${target.version ?? ""}:${target.webSearch}`}>
										<TableCell>
											<span className="flex items-center gap-2 font-medium">
												<ModelIcon iconId={getModelMeta(target.model).iconId} className="size-4" />
												{getModelMeta(target.model).label}
											</span>
										</TableCell>
										<TableCell>{target.providerName}</TableCell>
										<TableCell>{accessLabel(target.access)}</TableCell>
										<TableCell className="font-mono text-xs">{target.version ?? "—"}</TableCell>
										<TableCell>{target.webSearch ? "Yes" : "No"}</TableCell>
										<TableCell className="text-right font-mono text-xs tabular-nums">
											{target.costPerRunUsd == null ? "—" : `≈${formatUsd(target.costPerRunUsd)}/run`}
										</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					)}
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle>Platforms Not Configured</CardTitle>
					<CardDescription>
						Scrapers and direct APIs are listed separately. They do not return the same kind of answer.
					</CardDescription>
				</CardHeader>
				<CardContent>
					{overview.unconfigured.length === 0 ? (
						<p className="text-sm text-muted-foreground">Every trackable platform has a configured target.</p>
					) : (
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>Platform</TableHead>
									<TableHead>Scrapers</TableHead>
									<TableHead>Direct APIs</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{overview.unconfigured.map((platform) => (
									<TableRow key={platform.model}>
										<TableCell>
											<span className="flex items-center gap-2 font-medium">
												<ModelIcon iconId={getModelMeta(platform.model).iconId} className="size-4" />
												{getModelMeta(platform.model).label}
											</span>
										</TableCell>
										<TableCell>{namesFor(platform, "scraped")}</TableCell>
										<TableCell>{namesFor(platform, "api")}</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					)}
				</CardContent>
			</Card>

			<section className="max-w-3xl space-y-3">
				<div className="space-y-1">
					<h2 className="text-lg font-semibold">Production Deployment Examples</h2>
					<p className="text-sm text-muted-foreground">
						These examples call the production API at{" "}
						<code className="font-mono text-xs">{overview.productionApiBaseUrl}</code>. Organization keys use the{" "}
						<code className="font-mono text-xs">elmo_</code> prefix. Send the key as a Bearer token.
					</p>
				</div>
				{overview.productionExamples.map((example) => (
					<div key={example.title} className="space-y-2">
						<h3 className="text-sm font-medium">{example.title}</h3>
						<p className="text-sm text-muted-foreground">{example.description}</p>
						<CodeBlock code={example.code} />
					</div>
				))}
			</section>
		</div>
	);
}
