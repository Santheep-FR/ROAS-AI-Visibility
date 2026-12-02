import type { ReactNode } from "react";

export const formInputClass = "form-control mt-2";
export const formTextareaClass = `${formInputClass} min-h-20 resize-y leading-6`;

type FieldProps = {
	id: string;
	label: string;
	children: ReactNode;
	error?: string;
	hint?: string;
	required?: boolean;
};

export function Field({ id, label, children, error, hint, required }: FieldProps) {
	return (
		<div>
			<label className="form-label" htmlFor={id}>
				{label}
				{required ? (
					<span aria-hidden="true" className="required-mark">
						*
					</span>
				) : null}
			</label>
			{hint ? (
				<p className="form-hint" id={`${id}-hint`}>
					{hint}
				</p>
			) : null}
			{children}
			{error ? (
				<p className="form-error" id={`${id}-error`} role="alert">
					{error}
				</p>
			) : null}
		</div>
	);
}

export function describedBy(id: string, error?: string, hintId?: string) {
	const ids = [];

	if (hintId) {
		ids.push(hintId);
	}

	if (error) {
		ids.push(`${id}-error`);
	}

	return ids.length > 0 ? ids.join(" ") : undefined;
}
