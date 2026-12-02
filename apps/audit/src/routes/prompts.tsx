import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { type FormEvent, type KeyboardEvent, useState } from "react";
import { AuditStepLayout, StepFooter } from "../components/audit-step-layout";
import { describedBy, formInputClass, formTextareaClass } from "../components/form-field";
import { auditErrorMessage, suggestPrompts as requestPromptSuggestions } from "../lib/audit-api";
import { useAudit } from "../lib/audit-state";
import type { AiPromptSuggestion } from "../lib/audit-types";
import { MAX_PROMPTS, type PromptErrors, validatePrompts } from "../lib/audit-validation";
import { getExamplePrompts } from "../lib/example-prompts";

export const Route = createFileRoute("/prompts")({
	component: PromptsRoute,
});

function PromptsRoute() {
	const { state, addPrompt, updatePrompt, removePrompt } = useAudit();
	const navigate = useNavigate();
	const [manualPrompt, setManualPrompt] = useState("");
	const [message, setMessage] = useState<string | null>(null);
	const [errors, setErrors] = useState<PromptErrors>({ items: {} });
	const [suggestions, setSuggestions] = useState<AiPromptSuggestion[]>([]);
	const [suggesting, setSuggesting] = useState(false);
	const [suggestionError, setSuggestionError] = useState<string | null>(null);
	const examples = getExamplePrompts(state.brandDetails, state.brandProfile);
	const atMax = state.prompts.length >= MAX_PROMPTS;

	function addCandidate(value: string, clearManualInput: boolean): boolean {
		const trimmed = value.trim();

		if (!trimmed) {
			setMessage("Enter a prompt before adding it.");
			return false;
		}

		if (state.prompts.some((prompt) => prompt.trim().toLowerCase() === trimmed.toLowerCase())) {
			setMessage("That prompt is already in the list.");
			return false;
		}

		if (atMax) {
			setMessage(`The free audit uses exactly ${MAX_PROMPTS} prompts.`);
			return false;
		}

		addPrompt(trimmed);
		setMessage(null);

		if (clearManualInput) {
			setManualPrompt("");
		}

		return true;
	}

	function handleManualKeyDown(event: KeyboardEvent<HTMLInputElement>) {
		if (event.key === "Enter") {
			event.preventDefault();
			addCandidate(manualPrompt, true);
		}
	}

	async function handleSuggest() {
		setSuggesting(true);
		setSuggestionError(null);
		try {
			const result = await requestPromptSuggestions({
				brandDetails: {
					websiteUrl: state.brandDetails.websiteUrl,
					country: state.brandDetails.country,
				},
				brandProfile: state.brandProfile,
				competitors: state.competitors.map(({ name, websiteUrl }) => ({ name, websiteUrl })),
				prompts: state.prompts,
			});
			setSuggestions(result);
		} catch (error) {
			setSuggestionError(auditErrorMessage(error));
		} finally {
			setSuggesting(false);
		}
	}

	function handleAcceptSuggestion(suggestion: AiPromptSuggestion) {
		if (!addCandidate(suggestion.text, false)) {
			return;
		}
		setSuggestions((current) => current.filter((item) => item.id !== suggestion.id));
		setSuggestionError(null);
	}

	function handleContinue(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const nextErrors = validatePrompts(state.prompts);
		setErrors(nextErrors);

		if (!nextErrors.form && Object.keys(nextErrors.items).length === 0) {
			void navigate({ to: "/review" });
		}
	}

	return (
		<AuditStepLayout
			currentStep={3}
			description="Choose the questions the audit should answer. Start with the examples or add your own."
			title="Prompt Configuration"
		>
			<form noValidate onSubmit={handleContinue}>
				<div>
					<h2 className="text-base font-semibold text-ink">Example Prompts</h2>
					<p className="form-hint" id="examples-hint">
						These are starting points based on the category and country you entered. They are not tailored to your
						brand.
					</p>
					<ul aria-describedby="examples-hint" className="mt-4 space-y-3">
						{examples.map((prompt) => {
							const alreadyAdded = state.prompts.some(
								(item) => item.trim().toLowerCase() === prompt.trim().toLowerCase(),
							);

							return (
								<li
									className="flex flex-col gap-3 rounded-xl border border-line bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
									key={prompt}
								>
									<span className="text-sm leading-6 text-muted">{prompt}</span>
									<button
										className="button button-secondary"
										disabled={alreadyAdded || atMax}
										onClick={() => addCandidate(prompt, false)}
										type="button"
									>
										{alreadyAdded ? "Added" : "Add"}
									</button>
								</li>
							);
						})}
					</ul>
				</div>

				<div className="mt-8 rounded-xl border border-dashed border-line bg-white p-5">
					<label className="form-label" htmlFor="manualPrompt">
						Manual Prompt
					</label>
					<p className="form-hint" id="manualPrompt-hint">
						Type your own question and select Add prompt.
					</p>
					<div className="mt-3 flex flex-col gap-3 sm:flex-row">
						<input
							aria-describedby="manualPrompt-hint"
							className={formInputClass}
							id="manualPrompt"
							onChange={(event) => setManualPrompt(event.target.value)}
							onKeyDown={handleManualKeyDown}
							placeholder="What should buyers ask about your category?"
							type="text"
							value={manualPrompt}
						/>
						<button
							className="button button-secondary"
							disabled={atMax}
							onClick={() => addCandidate(manualPrompt, true)}
							type="button"
						>
							Add prompt
						</button>
					</div>
					{message ? (
						<p className="form-error mt-3" role="alert">
							{message}
						</p>
					) : null}
				</div>

				<div className="mt-8">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div>
							<h2 className="text-base font-semibold text-ink">Selected Prompts</h2>
							<p className="form-hint">Edit or remove any prompt.</p>
						</div>
						<span className="rounded-full bg-lime-soft px-3 py-1 text-sm font-medium text-ink">
							Total prompts: {state.prompts.length} / {MAX_PROMPTS}
						</span>
					</div>
					{errors.form ? (
						<p className="form-error mt-4" role="alert">
							{errors.form}
						</p>
					) : null}
					<ol className="mt-4 space-y-3">
						{state.prompts.map((prompt, index) => {
							const promptId = `prompt-${index}`;
							const error = errors.items[index];

							return (
								<li className="rounded-xl border border-line bg-surface p-4" key={promptId}>
									<div className="flex items-center justify-between gap-4">
										<label className="text-sm font-semibold text-ink" htmlFor={promptId}>
											Prompt {index + 1}
										</label>
										<button className="text-link text-danger" onClick={() => removePrompt(index)} type="button">
											Remove
										</button>
									</div>
									<textarea
										aria-describedby={describedBy(promptId, error)}
										aria-invalid={Boolean(error)}
										className={formTextareaClass}
										id={promptId}
										onChange={(event) => updatePrompt(index, event.target.value)}
										rows={2}
										value={prompt}
									/>
									{error ? (
										<p className="form-error mt-2" id={`${promptId}-error`} role="alert">
											{error}
										</p>
									) : null}
								</li>
							);
						})}
					</ol>
				</div>

				<div className="mt-6 rounded-xl border border-line bg-surface p-5">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div>
							<h2 className="text-base font-semibold text-ink">AI-Assisted Prompts</h2>
							<p className="form-hint">Generated prompts are added only after you accept them.</p>
						</div>
						<button
							className="button button-secondary"
							disabled={suggesting || atMax}
							onClick={() => void handleSuggest()}
							type="button"
						>
							{suggesting ? "Generating…" : "Generate Prompts"}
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
										<p className="text-sm font-semibold text-ink">{suggestion.category.replaceAll("_", " ")}</p>
										<span className="rounded-full bg-lime-soft px-3 py-1 text-sm font-medium text-ink">Suggested</span>
									</div>
									<p className="mt-3 text-sm leading-6 text-ink">{suggestion.text}</p>
									<p className="form-hint mt-2">{suggestion.rationale}</p>
									<div className="mt-3 flex flex-wrap gap-3">
										<button
											className="button button-secondary"
											disabled={atMax}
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

				<StepFooter backTo="/competitors" backLabel="Back to competitors">
					<button className="button button-primary" type="submit">
						Continue
					</button>
				</StepFooter>
			</form>
		</AuditStepLayout>
	);
}
