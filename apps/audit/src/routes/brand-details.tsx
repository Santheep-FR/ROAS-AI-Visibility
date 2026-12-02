import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { AuditStepLayout, StepFooter } from "../components/audit-step-layout";
import { CountrySelector } from "../components/country-selector";
import { describedBy, Field, formInputClass, formTextareaClass } from "../components/form-field";
import { auditErrorMessage, discoverBrand } from "../lib/audit-api";
import { useAudit } from "../lib/audit-state";
import type { BrandDiscovery, BrandProfile, DiscoveredPage } from "../lib/audit-types";
import {
	type BrandDetailsErrors,
	type BrandProfileErrors,
	validateBrandDetails,
	validateBrandProfile,
} from "../lib/audit-validation";

export const Route = createFileRoute("/brand-details")({
	component: BrandDetailsRoute,
});

const EMPTY_PROFILE: BrandProfile = {
	name: "",
	category: "",
	description: "",
	products: [],
	services: [],
};

type ApplyDiscovery = (profile: BrandProfile | null, page: DiscoveredPage | null) => void;
type DiscoveryRunResult = "needs-correction" | "ready";

function applyDiscovery(result: BrandDiscovery, apply: ApplyDiscovery): BrandProfileErrors {
	const errors = validateBrandProfile(result.profile);
	apply(result.profile, result.page);
	return errors;
}

function useBrandDiscovery(apply: ApplyDiscovery) {
	const [discovery, setDiscovery] = useState<BrandDiscovery | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [discovering, setDiscovering] = useState(false);
	const [attemptedUrl, setAttemptedUrl] = useState("");
	const [showCorrection, setShowCorrection] = useState(false);
	const [profileErrors, setProfileErrors] = useState<BrandProfileErrors>({});

	function resetForWebsite(value: string) {
		if (value.trim() === attemptedUrl) return;
		apply(null, null);
		setDiscovery(null);
		setError(null);
		setProfileErrors({});
		setAttemptedUrl("");
		setShowCorrection(false);
	}

	async function run(website: string): Promise<DiscoveryRunResult> {
		setDiscovering(true);
		setError(null);
		setAttemptedUrl(website);
		try {
			const result = await discoverBrand(website);
			const nextErrors = applyDiscovery(result, apply);
			setDiscovery(result);
			setProfileErrors(nextErrors);
			if (!result.page || Object.keys(nextErrors).length > 0) {
				setShowCorrection(true);
				return "needs-correction";
			}
			setShowCorrection(false);
			return "ready";
		} catch (cause) {
			apply(null, null);
			setDiscovery(null);
			setError(auditErrorMessage(cause));
			setShowCorrection(true);
			return "needs-correction";
		} finally {
			setDiscovering(false);
		}
	}

	return {
		discovery,
		error,
		discovering,
		attemptedUrl,
		showCorrection,
		profileErrors,
		resetForWebsite,
		run,
		openCorrection: () => setShowCorrection(true),
		closeCorrection: () => setShowCorrection(false),
		setProfileErrors,
	};
}

function BrandDetailsRoute() {
	const { state, updateBrandDetails, setBrandProfile, setDiscoveryPage } = useAudit();
	const navigate = useNavigate();
	const [detailsErrors, setDetailsErrors] = useState<BrandDetailsErrors>({});
	const brandDiscovery = useBrandDiscovery((profile, page) => {
		setBrandProfile(profile);
		setDiscoveryPage(page);
	});
	const details = state.brandDetails;
	const profile = state.brandProfile;

	function updateProfile(patch: Partial<BrandProfile>) {
		setBrandProfile({ ...(profile ?? EMPTY_PROFILE), ...patch });
	}

	async function handleSubmit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const nextDetailsErrors = validateBrandDetails(details);
		setDetailsErrors(nextDetailsErrors);
		if (Object.keys(nextDetailsErrors).length > 0) return;

		const website = details.websiteUrl.trim();
		if (brandDiscovery.attemptedUrl !== website) {
			const result = await brandDiscovery.run(website);
			if (result === "needs-correction") return;
			void navigate({ to: "/competitors" });
			return;
		}

		const nextProfileErrors = validateBrandProfile(profile);
		brandDiscovery.setProfileErrors(nextProfileErrors);
		if (Object.keys(nextProfileErrors).length > 0) {
			brandDiscovery.openCorrection();
			return;
		}
		void navigate({ to: "/competitors" });
	}

	return (
		<AuditStepLayout
			currentStep={1}
			description="Add your website, target market, and contact email. We read the website for brand details."
			title="Brand Details"
		>
			<form noValidate onSubmit={(event) => void handleSubmit(event)}>
				<div className="form-grid">
					<div className="sm:col-span-2">
						<Field
							error={detailsErrors.websiteUrl}
							hint="Include https://. We read the homepage to identify your brand."
							id="websiteUrl"
							label="Website URL"
							required
						>
							<input
								aria-describedby={describedBy("websiteUrl", detailsErrors.websiteUrl, "websiteUrl-hint")}
								aria-invalid={Boolean(detailsErrors.websiteUrl)}
								autoComplete="url"
								className={formInputClass}
								id="websiteUrl"
								onChange={(event) => {
									updateBrandDetails({ websiteUrl: event.target.value });
									brandDiscovery.resetForWebsite(event.target.value);
								}}
								placeholder="https://example.com"
								required
								type="url"
								value={details.websiteUrl}
							/>
						</Field>
					</div>

					<Field error={detailsErrors.country} id="country" label="Target Country" required>
						<CountrySelector
							describedBy={describedBy("country", detailsErrors.country)}
							id="country"
							invalid={Boolean(detailsErrors.country)}
							onChange={(country) => updateBrandDetails({ country })}
							required
							value={details.country}
						/>
					</Field>

					<Field
						error={detailsErrors.contactEmail}
						hint="We use this only for this audit."
						id="contactEmail"
						label="Contact Email"
						required
					>
						<input
							aria-describedby={describedBy("contactEmail", detailsErrors.contactEmail, "contactEmail-hint")}
							aria-invalid={Boolean(detailsErrors.contactEmail)}
							autoComplete="email"
							className={formInputClass}
							id="contactEmail"
							onChange={(event) => updateBrandDetails({ contactEmail: event.target.value })}
							placeholder="you@example.com"
							required
							type="email"
							value={details.contactEmail}
						/>
					</Field>
				</div>

				<DiscoveryStatus discovering={brandDiscovery.discovering} warnings={discoveryWarnings(brandDiscovery)} />

				{profile?.name && !brandDiscovery.showCorrection ? (
					<DetectedPanel profile={profile} onEdit={brandDiscovery.openCorrection} />
				) : null}

				{brandDiscovery.showCorrection ? (
					<CorrectionPanel
						errors={brandDiscovery.profileErrors}
						onChange={updateProfile}
						onUseDetected={profile?.name ? brandDiscovery.closeCorrection : undefined}
						profile={profile}
					/>
				) : null}

				<StepFooter backTo="/" backLabel="Back to landing page">
					<button className="button button-primary" disabled={brandDiscovery.discovering} type="submit">
						{brandDiscovery.discovering ? "Reading Website…" : "Continue"}
					</button>
				</StepFooter>
			</form>
		</AuditStepLayout>
	);
}

function discoveryWarnings(brandDiscovery: ReturnType<typeof useBrandDiscovery>): string[] {
	if (brandDiscovery.discovery) return brandDiscovery.discovery.warnings;
	if (brandDiscovery.error) return [brandDiscovery.error];
	return [];
}

function DiscoveryStatus({ discovering, warnings }: { discovering: boolean; warnings: string[] }) {
	return (
		<>
			{discovering ? (
				<div className="notice mt-8" role="status">
					Reading your homepage for brand details…
				</div>
			) : null}
			{warnings.length > 0 ? (
				<div className="notice notice-warning mt-8" role="status">
					<p className="font-semibold">Check the details we found.</p>
					<ul className="mt-2 list-disc space-y-1 pl-5">
						{warnings.map((warning) => (
							<li key={warning}>{warning}</li>
						))}
					</ul>
				</div>
			) : null}
		</>
	);
}

function DetectedPanel({ profile, onEdit }: { profile: BrandProfile; onEdit: () => void }) {
	return (
		<section aria-label="Detected brand details" className="detected-panel mt-8">
			<div className="detected-panel-heading">
				<div>
					<p className="eyebrow">Read From Website</p>
					<h2 className="detected-title">{profile.name}</h2>
				</div>
				<button className="button button-secondary" onClick={onEdit} type="button">
					Edit Detected Details
				</button>
			</div>
			<dl className="detected-grid">
				<div>
					<dt>Category</dt>
					<dd>{profile.category}</dd>
				</div>
				<div>
					<dt>Description</dt>
					<dd>{profile.description || "Not provided"}</dd>
				</div>
				<div>
					<dt>Products</dt>
					<dd>{profile.products.join(", ") || "Not provided"}</dd>
				</div>
				<div>
					<dt>Services</dt>
					<dd>{profile.services.join(", ") || "Not provided"}</dd>
				</div>
			</dl>
		</section>
	);
}

type CorrectionPanelProps = {
	profile: BrandProfile | null;
	errors: BrandProfileErrors;
	onChange: (patch: Partial<BrandProfile>) => void;
	onUseDetected: (() => void) | undefined;
};

function CorrectionPanel({ profile, errors, onChange, onUseDetected }: CorrectionPanelProps) {
	return (
		<section aria-label="Correct brand details" className="correction-panel mt-8">
			<div className="detected-panel-heading">
				<div>
					<p className="eyebrow">Correction</p>
					<h2 className="detected-title">Confirm Your Brand Details</h2>
				</div>
				{onUseDetected ? (
					<button className="button button-secondary" onClick={onUseDetected} type="button">
						Use Detected Details
					</button>
				) : null}
			</div>
			<p className="form-hint">
				These fields stay hidden unless the website could not be read or you want to change what we found.
			</p>
			<div className="form-grid mt-6">
				<Field error={errors.name} id="brandName" label="Brand or Business Name" required>
					<input
						aria-describedby={describedBy("brandName", errors.name)}
						aria-invalid={Boolean(errors.name)}
						autoComplete="organization"
						className={formInputClass}
						id="brandName"
						onChange={(event) => onChange({ name: event.target.value })}
						placeholder="Your brand name"
						required
						type="text"
						value={profile?.name ?? ""}
					/>
				</Field>
				<Field
					error={errors.category}
					hint="For example, project management software or specialty coffee."
					id="category"
					label="Business Category or Industry"
					required
				>
					<input
						aria-describedby={describedBy("category", errors.category, "category-hint")}
						aria-invalid={Boolean(errors.category)}
						className={formInputClass}
						id="category"
						onChange={(event) => onChange({ category: event.target.value })}
						placeholder="Your category or industry"
						required
						type="text"
						value={profile?.category ?? ""}
					/>
				</Field>
				<div className="sm:col-span-2">
					<Field hint="Optional context used to frame the audit prompts." id="description" label="Business Description">
						<textarea
							aria-describedby="description-hint"
							className={formTextareaClass}
							id="description"
							onChange={(event) => onChange({ description: event.target.value })}
							placeholder="What does your business offer, and who is it for?"
							rows={3}
							value={profile?.description ?? ""}
						/>
					</Field>
				</div>
				<Field hint="Separate multiple products with commas." id="products" label="Products">
					<input
						aria-describedby="products-hint"
						className={formInputClass}
						id="products"
						onChange={(event) =>
							onChange({
								products: event.target.value
									.split(",")
									.map((product) => product.trim())
									.filter(Boolean),
							})
						}
						placeholder="Product one, product two"
						type="text"
						value={profile?.products.join(", ") ?? ""}
					/>
				</Field>
				<Field hint="Separate multiple services with commas." id="services" label="Services">
					<input
						aria-describedby="services-hint"
						className={formInputClass}
						id="services"
						onChange={(event) =>
							onChange({
								services: event.target.value
									.split(",")
									.map((service) => service.trim())
									.filter(Boolean),
							})
						}
						placeholder="Service one, service two"
						type="text"
						value={profile?.services.join(", ") ?? ""}
					/>
				</Field>
			</div>
		</section>
	);
}
