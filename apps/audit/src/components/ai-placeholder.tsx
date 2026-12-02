import { useState } from "react";

type AiPlaceholderProps = {
	title: string;
	description: string;
	message: string;
};

export function AiPlaceholder({ title, description, message }: AiPlaceholderProps) {
	const [isVisible, setIsVisible] = useState(false);

	return (
		<div className="placeholder-panel">
			<div>
				<p className="placeholder-title">{title}</p>
				<p className="placeholder-copy">{description}</p>
			</div>
			<button className="button button-secondary" onClick={() => setIsVisible(true)} type="button">
				Coming soon
			</button>
			{isVisible ? (
				<p className="placeholder-message" role="status">
					{message}
				</p>
			) : null}
		</div>
	);
}
