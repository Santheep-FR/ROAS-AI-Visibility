import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { DEFAULT_EXPIRY_CHOICE, EXPIRY_CHOICES, type ExpiryChoice } from "@/lib/share/client-form";

const CHOICE_LABELS = Object.fromEntries(EXPIRY_CHOICES.map((choice) => [choice.value, choice.label]));

export function ExpiryField({
	idPrefix,
	choice,
	customDate,
	onChoice,
	onCustomDate,
	error,
	disabled,
}: {
	idPrefix: string;
	choice: ExpiryChoice;
	customDate: string;
	onChoice: (choice: ExpiryChoice) => void;
	onCustomDate: (date: string) => void;
	error?: string;
	disabled?: boolean;
}) {
	return (
		<div className="space-y-2">
			<Label htmlFor={`${idPrefix}-expiry`}>Expiration</Label>
			<Select
				items={CHOICE_LABELS}
				value={choice}
				disabled={disabled}
				onValueChange={(value) => onChoice((value ?? DEFAULT_EXPIRY_CHOICE) as ExpiryChoice)}
			>
				<SelectTrigger id={`${idPrefix}-expiry`} className="w-full" aria-invalid={error ? true : undefined}>
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{EXPIRY_CHOICES.map((option) => (
						<SelectItem key={option.value} value={option.value}>
							{option.label}
						</SelectItem>
					))}
				</SelectContent>
			</Select>

			{choice === "custom" && (
				<div className="space-y-1">
					<Input
						id={`${idPrefix}-expiry-date`}
						type="date"
						aria-label="Custom expiration date"
						min={new Date().toISOString().slice(0, 10)}
						value={customDate}
						disabled={disabled}
						onChange={(event) => onCustomDate(event.target.value)}
					/>
					<p className="text-xs text-muted-foreground">The link keeps working through the end of this day (UTC).</p>
				</div>
			)}
			{choice === "never" && (
				<p className="text-xs text-muted-foreground">Anyone with the link keeps access until you revoke it.</p>
			)}
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
		</div>
	);
}
