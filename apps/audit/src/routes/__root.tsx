/// <reference types="vite/client" />

import { Asset, createRootRoute, Link, Outlet, Scripts, useTags } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AuditProvider } from "../lib/audit-state";
import appCss from "../styles.css?url";

const SITE_NAME = "ROAS Digital AI Visibility Audit";
const SITE_DESCRIPTION = "A paid one-time audit showing how AI answer engines mention, cite, and describe your brand.";

export const Route = createRootRoute({
	head: () => ({
		meta: [
			{ charSet: "utf-8" },
			{ name: "viewport", content: "width=device-width, initial-scale=1" },
			{ title: `${SITE_NAME} · See how AI describes your brand` },
			{ name: "description", content: SITE_DESCRIPTION },
			{ property: "og:site_name", content: SITE_NAME },
			{ property: "og:locale", content: "en_US" },
			{ property: "og:type", content: "website" },
			{ property: "og:title", content: SITE_NAME },
			{ property: "og:description", content: SITE_DESCRIPTION },
			{ name: "twitter:card", content: "summary_large_image" },
			{ name: "twitter:title", content: SITE_NAME },
			{ name: "twitter:description", content: SITE_DESCRIPTION },
			{ name: "theme-color", content: "#000000" },
		],
		links: [
			{ rel: "preconnect", href: "https://fonts.googleapis.com" },
			{ rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
			{
				rel: "stylesheet",
				href: "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Poppins:wght@600;700;800&display=swap",
			},
			{ rel: "stylesheet", href: appCss },
		],
	}),
	component: RootComponent,
	notFoundComponent: NotFoundComponent,
});

function RootComponent() {
	return (
		<AuditProvider>
			<RootDocument>
				<Outlet />
			</RootDocument>
		</AuditProvider>
	);
}

function NotFoundComponent() {
	return (
		<RootDocument>
			<main className="app-main">
				<h1 className="section-title">Page Not Found</h1>
				<p className="section-copy">The page you requested does not exist.</p>
				<Link className="text-link mt-6 inline-block" to="/">
					Return Home
				</Link>
			</main>
		</RootDocument>
	);
}

function PageHead() {
	return useTags().map((tag) => <Asset {...tag} key={`tsr-meta-${JSON.stringify(tag)}`} />);
}

function SiteHeader() {
	return (
		<header className="site-header">
			<div className="site-header-inner">
				<Link className="site-brand" to="/">
					<span aria-hidden="true" className="brand-mark">
						RO
					</span>
					<span>
						ROAS Digital
						<span className="brand-subtitle"> AI Visibility Audit</span>
					</span>
				</Link>
				<nav aria-label="Main navigation" className="site-nav">
					<Link to="/">Home</Link>
					<Link to="/brand-details">Start Audit</Link>
					<Link className="button button-primary header-cta" to="/brand-details">
						Get Your Audit
					</Link>
				</nav>
			</div>
		</header>
	);
}

function SiteFooter() {
	return (
		<footer className="site-footer">
			<div className="site-footer-inner">
				<p>© {new Date().getFullYear()} ROAS Digital. All rights reserved.</p>
				<p>
					Built for brands that want to know what AI says. <Link to="/brand-details">Start your audit</Link>.
				</p>
			</div>
		</footer>
	);
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
	return (
		<html lang="en">
			<head>
				<PageHead />
			</head>
			<body>
				<SiteHeader />
				{children}
				<SiteFooter />
				<Scripts />
			</body>
		</html>
	);
}
