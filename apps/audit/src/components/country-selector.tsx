import { useMemo, useState } from "react";
import { type Country, searchCountries } from "../lib/countries";
import { formInputClass } from "./form-field";

type CountrySelectorProps = {
	id: string;
	value: string;
	onChange: (value: string) => void;
	describedBy?: string;
	invalid?: boolean;
	required?: boolean;
};

export function CountrySelector({ id, value, onChange, describedBy, invalid, required }: CountrySelectorProps) {
	const listId = `${id}-options`;
	const [open, setOpen] = useState(false);
	const [activeIndex, setActiveIndex] = useState(0);
	const options = useMemo(() => searchCountries(value), [value]);

	function selectCountry(country: Country) {
		onChange(country.name);
		setOpen(false);
		setActiveIndex(0);
	}

	return (
		<div className="relative">
			<input
				aria-activedescendant={open && options[activeIndex] ? `${id}-option-${options[activeIndex]?.code}` : undefined}
				aria-autocomplete="list"
				aria-controls={listId}
				aria-describedby={describedBy}
				aria-expanded={open}
				aria-invalid={invalid}
				autoComplete="off"
				className={formInputClass}
				id={id}
				onBlur={() => setOpen(false)}
				onChange={(event) => {
					onChange(event.target.value);
					setActiveIndex(0);
					setOpen(true);
				}}
				onFocus={() => setOpen(true)}
				onKeyDown={(event) => {
					if (event.key === "ArrowDown") {
						event.preventDefault();
						setOpen(true);
						setActiveIndex((current) => Math.min(current + 1, Math.max(0, options.length - 1)));
					} else if (event.key === "ArrowUp") {
						event.preventDefault();
						setActiveIndex((current) => Math.max(0, current - 1));
					} else if (event.key === "Enter" && open && options[activeIndex]) {
						event.preventDefault();
						selectCountry(options[activeIndex] as Country);
					} else if (event.key === "Escape") {
						setOpen(false);
					}
				}}
				placeholder="Search countries"
				required={required}
				role="combobox"
				type="text"
				value={value}
			/>
			{open && options.length > 0 ? (
				<div className="country-options" id={listId} role="listbox">
					{options.map((country, index) => (
						<button
							aria-selected={value === country.name}
							className="country-option"
							data-active={index === activeIndex}
							id={`${id}-option-${country.code}`}
							key={country.code}
							onClick={() => selectCountry(country)}
							onMouseDown={(event) => event.preventDefault()}
							role="option"
							tabIndex={-1}
							type="button"
						>
							<span className="font-medium">{country.name}</span>
							<span className="ml-2 text-muted-soft">{country.code}</span>
						</button>
					))}
				</div>
			) : null}
		</div>
	);
}
