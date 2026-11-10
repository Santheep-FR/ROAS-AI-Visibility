import * as Sentry from "@sentry/tanstackstart-react";

// Server events record the request URL, and a client's share link carries its secret in that path.
const SHARE_LINK_SECRET = /\/client\/[A-Za-z0-9_-]{43}/g;
const redactShareLinks = (event) => JSON.parse(JSON.stringify(event).replace(SHARE_LINK_SECRET, "/client/[redacted]"));

if (process.env.SENTRY_DSN) {
	Sentry.init({
		dsn: process.env.SENTRY_DSN,
		environment: process.env.ENVIRONMENT || "development",
		tracesSampleRate: 1.0,
		beforeSend: redactShareLinks,
		beforeSendTransaction: redactShareLinks,
	});
}
