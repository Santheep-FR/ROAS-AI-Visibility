import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { AuditRoutePath } from "../lib/audit-types";

type SummarySectionProps = {
	title: string;
	editTo: AuditRoutePath;
	children: ReactNode;
};

export function SummarySection({ title, editTo, children }: SummarySectionProps) {
	return (
		<section className="summary-section">
			<div className="summary-section-heading">
				<h2 className="summary-section-title">{title}</h2>
				<Link className="text-link" to={editTo}>
					Edit
				</Link>
			</div>
			<div className="mt-4">{children}</div>
		</section>
	);
}

export function SummaryRow({ label, value }: { label: string; value: ReactNode }) {
	return (
		<div className="summary-row">
			<dt>{label}</dt>
			<dd>{value}</dd>
		</div>
	);
}
