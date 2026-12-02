import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
	component: Home,
});

const deliverables = [
	{
		title: "Answer Engine Snapshot",
		description:
			"See where leading answer engines mention, cite, and describe your brand across a defined set of prompts.",
	},
	{
		title: "Citation Breakdown",
		description:
			"Understand which sources are cited, how often they appear, and where competitors are taking visibility.",
	},
	{
		title: "Narrative Review",
		description:
			"Review the language used to describe your brand, including strengths, gaps, and recurring misstatements.",
	},
	{
		title: "Priority Actions",
		description: "Get a focused list of next steps you can hand to your content, PR, or growth team.",
	},
] as const;

const steps = [
	{
		step: "01",
		title: "Share Your Website",
		description: "Add your website, target country, and contact email. We read the site for brand details.",
	},
	{
		step: "02",
		title: "We Run the Audit",
		description: "We collect answers and citations from a controlled prompt set across three answer engines.",
	},
	{
		step: "03",
		title: "Review the Report",
		description: "Receive a clear report with evidence, findings, and practical recommendations.",
	},
] as const;

function Home() {
	return (
		<main>
			<Hero />
			<Deliverables />
			<Process />
			<Closing />
		</main>
	);
}

function Hero() {
	return (
		<section className="home-hero">
			<div aria-hidden="true" className="hero-glow" />
			<div className="hero-inner">
				<div>
					<p className="hero-badge">A one-time AI visibility audit</p>
					<h1 className="hero-title">See how AI describes your brand.</h1>
					<p className="hero-copy">
						ROAS Digital AI Visibility Audit shows where answer engines mention your brand, which sources they cite, and
						what you can do to improve your presence.
					</p>
					<div className="hero-actions">
						<Link className="button button-primary" to="/brand-details">
							Start Your Audit
						</Link>
						<a className="button button-secondary" href="#how-it-works">
							See How It Works
						</a>
					</div>
					<p className="hero-note">No subscription. No dashboard setup. Just a focused report.</p>
				</div>
				<div className="report-preview">
					<div className="preview-header">
						<div>
							<p className="preview-title">Visibility Summary</p>
							<p className="preview-subtitle">Sample report</p>
						</div>
						<span className="status-pill">Ready To Review</span>
					</div>
					<div className="preview-metrics">
						<Metric label="Prompts tracked" value="40" />
						<Metric label="Sources cited" value="18" />
						<Metric label="Priority gaps" value="6" />
					</div>
					<div className="preview-rows">
						<PreviewRow label="Brand mentioned" value="68%" tone="positive" />
						<PreviewRow label="Accurate description" value="72%" tone="positive" />
						<PreviewRow label="Competitor share of voice" value="51%" tone="attention" />
					</div>
				</div>
			</div>
		</section>
	);
}

function Metric({ label, value }: { label: string; value: string }) {
	return (
		<div className="metric-card">
			<p className="metric-value">{value}</p>
			<p className="metric-label">{label}</p>
		</div>
	);
}

function PreviewRow({ label, value, tone }: { label: string; value: string; tone: "positive" | "attention" }) {
	return (
		<div className="preview-row">
			<span>{label}</span>
			<span className={tone === "positive" ? "status-pill" : "status-pill status-pill-warn"}>{value}</span>
		</div>
	);
}

function Deliverables() {
	return (
		<section className="section" id="what-you-get">
			<div className="section-intro">
				<p className="eyebrow">What You Get</p>
				<h2 className="section-title">A Clear View Of Your AI Presence.</h2>
				<p className="section-copy">
					Each audit turns scattered answer-engine signals into a report your team can use.
				</p>
			</div>
			<div className="card-grid card-grid-two section-block">
				{deliverables.map((item) => (
					<article className="card" key={item.title}>
						<div aria-hidden="true" className="card-icon">
							<CheckIcon />
						</div>
						<h3 className="card-title">{item.title}</h3>
						<p className="card-copy">{item.description}</p>
					</article>
				))}
			</div>
		</section>
	);
}

function Process() {
	return (
		<section className="section section-band" id="how-it-works">
			<div className="section-intro">
				<p className="eyebrow">How It Works</p>
				<h2 className="section-title">From Prompt Set To Practical Next Steps.</h2>
				<p className="section-copy">The process stays simple so you can get a useful answer without a new workflow.</p>
			</div>
			<div className="card-grid card-grid-three section-block">
				{steps.map((item) => (
					<article className="process-card" key={item.step}>
						<span className="process-number">{item.step}</span>
						<h3 className="card-title">{item.title}</h3>
						<p className="card-copy">{item.description}</p>
					</article>
				))}
			</div>
		</section>
	);
}

function Closing() {
	return (
		<section className="section">
			<div className="closing-panel">
				<h2 className="closing-title">Know What AI Says Before Your Buyers Ask.</h2>
				<p className="closing-copy">
					Start with a one-time audit of your brand across answer engines and turn the findings into your next
					visibility plan.
				</p>
				<Link className="button button-light closing-action" to="/brand-details">
					Start Your Audit
				</Link>
			</div>
		</section>
	);
}

function CheckIcon() {
	return (
		<svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 16 16">
			<path
				d="m3.5 8.5 3 3 6-6"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.75"
			/>
		</svg>
	);
}
