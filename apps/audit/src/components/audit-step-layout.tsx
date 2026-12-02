import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { AuditRoutePath } from "../lib/audit-types";

const steps = ["Brand Details", "Competitors", "Prompts", "Review"] as const;

type AuditStepLayoutProps = {
	currentStep: number;
	title: string;
	description: string;
	eyebrow?: string;
	children: ReactNode;
};

export function AuditStepLayout({ currentStep, title, description, eyebrow, children }: AuditStepLayoutProps) {
	return (
		<main className="app-main">
			<div>
				<Link className="text-link" to="/">
					<span aria-hidden="true">←</span> ROAS Digital AI Visibility Audit
				</Link>
				<StepProgress currentStep={currentStep} />
				<section className="card mt-8">
					<p className="eyebrow">{eyebrow ?? `Step ${currentStep} of 4`}</p>
					<h1 className="section-title">{title}</h1>
					<p className="section-copy">{description}</p>
					<div className="mt-8">{children}</div>
				</section>
			</div>
		</main>
	);
}

type StepFooterProps = {
	backTo: AuditRoutePath;
	backLabel: string;
	children: ReactNode;
};

export function StepFooter({ backTo, backLabel, children }: StepFooterProps) {
	return (
		<div className="mt-10 flex flex-col-reverse gap-3 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
			<Link className="button button-secondary" to={backTo}>
				{backLabel}
			</Link>
			<div className="flex flex-wrap justify-end gap-3">{children}</div>
		</div>
	);
}

function StepProgress({ currentStep }: { currentStep: number }) {
	return (
		<nav aria-label="Audit progress" className="step-progress mt-8">
			<ol className="flex gap-3 overflow-x-auto pb-1">
				{steps.map((label, index) => {
					const stepNumber = index + 1;

					return (
						<li aria-current={stepNumber === currentStep ? "step" : undefined} className="step-item" key={label}>
							<span aria-hidden="true" className="step-number">
								{String(stepNumber).padStart(2, "0")}
							</span>
							<span>{label}</span>
						</li>
					);
				})}
			</ol>
		</nav>
	);
}
