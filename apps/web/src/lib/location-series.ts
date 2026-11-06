const SEPARATOR = "\u0000";

/** Carry-forward key for one prompt in one country. Countries of the same prompt stay separate until their counts are added. */
export function locationSeriesKey(promptId: string, country: string | null | undefined): string {
	return `${promptId}${SEPARATOR}${country ?? ""}`;
}

export function promptIdFromSeries(seriesKey: string): string {
	const cut = seriesKey.indexOf(SEPARATOR);
	return cut === -1 ? seriesKey : seriesKey.slice(0, cut);
}
