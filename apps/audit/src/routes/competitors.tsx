import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { AuditStepLayout, StepFooter } from "../components/audit-step-layout";
import { describedBy, Field, formInputClass } from "../components/form-field";
import { auditErrorMessage, suggestCompetitors as requestCompetitorSuggestions } from "../lib/audit-api";
import { useAudit } from "../lib/audit-state";
import type { AiCompetitorSuggestion } from "../lib/audit-types";
import {
	type CompetitorDraftErrors,
	type CompetitorErrors,
	isDuplicateCompetitor,
	MAX_COMPETITORS,
	validateCompetitorDraft,
	validateCompetitors,
} from "../lib/audit-validation";

export const Route = createFileRoute("/competitors")({
	component: CompetitorsRoute,
});

function CompetitorsRoute() {
	const { state, addCompetitor, updateCompetitor, removeCompetitor } = useAudit();
	const navigate = useNavigate();
	const [name, setName] = useState("");
	const [websiteUrl, setWebsiteUrl] = useState("");
	const [draftErrors, setDraftErrors] = useState<CompetitorDraftErrors>({});
	const [stepErrors, setStepErrors] = useState<CompetitorErrors>({ items: {} });
	const [suggestions, setSuggestions] = useState<AiCompetitorSuggestion[]>([]);
	const [suggesting, setSuggesting] = useState(false);
	const [suggestionError, setSuggestionError] = useState<string | null>(null);
	const atMax = state.competitors.length >= MAX_COMPETITORS;

	function handleAdd() {
		const nextErrors = validateCompetitorDraft(name, websiteUrl);
		setDraftErrors(nextErrors);

		if (nextErrors.form || nextErrors.name || nextErrors.websiteUrl) {
			return;
		}

		if (atMax) {
			setDraftErrors({ form: `You can add up to ${MAX_COMPETITORS} competitors.` });
			return;
		}

		if (isDuplicateCompetitor(state.competitors, name, websiteUrl)) {
			setDraftErrors({ form: "That competitor has already been added." });
			return;
		}

		addCompetitor({ name: name.trim(), websiteUrl: websiteUrl.trim() });
		setName("");
		setWebsiteUrl("");
		setDraftErrors({});
		setStepErrors({ items: {} });
	}

	async function handleSuggest() {
		setSuggesting(true);
		setSuggestionError(null);
		try {
			const result = await requestCompetitorSuggestions({
				brandDetails: {
					websiteUrl: state.brandDetails.websiteUrl,
					country: state.brandDetails.country,
				},
				brandProfile: state.brandProfile,
			});
			setSuggestions(result);
		} catch (error) {
			setSuggestionError(auditErrorMessage(error));
		} finally {
			setSuggesting(false);
		}
	}

	function handleAcceptSuggestion(suggestion: AiCompetitorSuggestion) {
		if (!suggestion.verified) {
			setSuggestionError("Only suggestions with a reachable website can be added.");
			return;
		}
		if (atMax) {
			setSuggestionError(`You can add up to ${MAX_COMPETITORS} competitors.`);
			return;
		}
		if (isDuplicateCompetitor(state.competitors, suggestion.name, suggestion.websiteUrl)) {
			setSuggestionError("That competitor has already been added.");
			return;
		}

		const errors = validateCompetitorDraft(suggestion.name, suggestion.websiteUrl);
		if (errors.form || errors.name || errors.websiteUrl) {
			setSuggestionError("That suggestion could not be validated. Add the competitor manually instead.");
			return;
		}

		addCompetitor({ name: suggestion.name.trim(), websiteUrl: suggestion.websiteUrl.trim() });
		setSuggestions((current) => current.filter((item) => item.id !== suggestion.id));
		setSuggestionError(null);
		setStepErrors({ items: {} });
	}

	function handleContinue(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const nextErrors = validateCompetitors(state.competitors);
		setStepErrors(nextErrors);

		if (!nextErrors.form && Object.keys(nextErrors.items).length === 0) {
			void navigate({ to: "/prompts" });
		}
	}

	return (
		<AuditStepLayout
			currentStep={2}
			description="Add the brands you want to compare against. You can use names, website URLs, or both."
			title="Competitors"
		>
			<form noValidate onSubmit={handleContinue}>
				<div className="flex flex-wrap items-center justify-between gap-3">
					<div>
						<h2 className="text-base font-semibold text-ink">Your Competitors</h2>
						<p className="form-hint">Add at least one and up to five competitors.</p>
					</div>
					<span className="rounded-full bg-lime-soft px-3 py-1 text-sm font-medium text-ink">
						{state.competitors.length} / {MAX_COMPETITORS}
					</span>
				</div>

				{stepErrors.form ? (
					<p className="form-error mt-4" role="alert">
						{stepErrors.form}
					</p>
				) : null}

				<div className="mt-5 space-y-4">
					{state.competitors.length === 0 ? <p className="empty-state">No competitors added yet.</p> : null}
					{state.competitors.map((competitor, index) => {
						const errors = stepErrors.items[competitor.id] ?? {};
						const nameId = `competitor-name-${competitor.id}`;
						const urlId = `competitor-url-${competitor.id}`;

						return (
							<div className="rounded-xl border border-line bg-surface p-4" key={competitor.id}>
								<div className="flex items-center justify-between gap-4">
									<p className="text-sm font-semibold text-ink">Competitor {index + 1}</p>
									<button
										className="text-link text-danger"
										onClick={() => removeCompetitor(competitor.id)}
										type="button"
									>
										Remove
									</button>
								</div>
								<div className="form-grid mt-4">
									<Field error={errors.name} id={nameId} label="Competitor Name">
										<input
											aria-describedby={describedBy(nameId, errors.name)}
											aria-invalid={Boolean(errors.name)}
											className={formInputClass}
											id={nameId}
											onChange={(event) => updateCompetitor(competitor.id, { name: event.target.value })}
											placeholder="Competitor name"
											type="text"
											value={competitor.name}
										/>
									</Field>
									<Field error={errors.websiteUrl} id={urlId} label="Competitor Website URL">
										<input
											aria-describedby={describedBy(urlId, errors.websiteUrl)}
											aria-invalid={Boolean(errors.websiteUrl)}
											className={formInputClass}
											id={urlId}
											onChange={(event) => updateCompetitor(competitor.id, { websiteUrl: event.target.value })}
											placeholder="https://competitor.com"
											type="url"
											value={competitor.websiteUrl}
										/>
									</Field>
								</div>
							</div>
						);
					})}
				</div>

				<div className="mt-6 rounded-xl border border-dashed border-line bg-white p-5">
					<h2 className="text-base font-semibold text-ink">Add a Competitor</h2>
					<p className="form-hint">Enter a name, a website URL, or both.</p>
					<div className="form-grid mt-4">
						<Field error={draftErrors.name} id="newCompetitorName" label="Name">
							<input
								aria-describedby={describedBy("newCompetitorName", draftErrors.name)}
								aria-invalid={Boolean(draftErrors.name)}
								className={formInputClass}
								id="newCompetitorName"
								onChange={(event) => setName(event.target.value)}
								placeholder="Competitor name"
								type="text"
								value={name}
							/>
						</Field>
						<Field error={draftErrors.websiteUrl} id="newCompetitorUrl" label="Website URL">
							<input
								aria-describedby={describedBy("newCompetitorUrl", draftErrors.websiteUrl)}
								aria-invalid={Boolean(draftErrors.websiteUrl)}
								className={formInputClass}
								id="newCompetitorUrl"
								onChange={(event) => setWebsiteUrl(event.target.value)}
								placeholder="https://competitor.com"
								type="url"
								value={websiteUrl}
							/>
						</Field>
					</div>
					{draftErrors.form ? (
						<p className="form-error mt-3" role="alert">
							{draftErrors.form}
						</p>
					) : null}
					<button className="button button-secondary mt-4" disabled={atMax} onClick={handleAdd} type="button">
						Add competitor
					</button>
				</div>

				<div className="mt-6 rounded-xl border border-line bg-surface p-5">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div>
							<h2 className="text-base font-semibold text-ink">AI-Assisted Discovery</h2>
							<p className="form-hint">Suggestions are checked before they can be added to your audit.</p>
						</div>
						<button
							className="button button-secondary"
							disabled={suggesting || !state.brandDetails.websiteUrl.trim()}
							onClick={() => void handleSuggest()}
							type="button"
						>
							{suggesting ? "Suggesting…" : "Suggest Competitors"}
						</button>
					</div>

					{suggestionError ? (
						<p className="notice notice-warning mt-4" role="alert">
							{suggestionError}
						</p>
					) : null}

					{suggestions.length > 0 ? (
						<ul className="mt-4 space-y-3">
							{suggestions.map((suggestion) => (
								<li className="rounded-xl border border-line bg-white p-4" key={suggestion.id}>
									<div className="flex flex-wrap items-center justify-between gap-3">
										<div>
											<p className="text-sm font-semibold text-ink">{suggestion.name}</p>
											<p className="form-hint">{suggestion.websiteUrl}</p>
										</div>
										<span className="rounded-full bg-lime-soft px-3 py-1 text-sm font-medium text-ink">
											{suggestion.relevance} relevance
										</span>
									</div>
									<p className="mt-3 text-sm leading-6 text-ink">{suggestion.explanation}</p>
									<p className={`form-hint mt-2 ${suggestion.verified ? "" : "text-danger"}`}>
										{suggestion.verificationMessage}
									</p>
									<div className="mt-3 flex flex-wrap gap-3">
										<button
											className="button button-secondary"
											disabled={!suggestion.verified || atMax}
											onClick={() => handleAcceptSuggestion(suggestion)}
											type="button"
										>
											Add
										</button>
										<button
											className="text-link"
											onClick={() => setSuggestions((current) => current.filter((item) => item.id !== suggestion.id))}
											type="button"
										>
											Dismiss
										</button>
									</div>
								</li>
							))}
						</ul>
					) : null}
				</div>

				<StepFooter backTo="/brand-details" backLabel="Back to brand details">
					<button className="button button-primary" type="submit">
						Continue
					</button>
				</StepFooter>
			</form>
		</AuditStepLayout>
	);
}
