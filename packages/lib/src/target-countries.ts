/**
 * ISO 3166-1 alpha-2 codes a brand may be tracked in. An empty selection is
 * valid and means the historical unscoped run.
 */
const ISO_3166_ALPHA2 = `
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ
BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ
DE DJ DK DM DO DZ
EC EE EG EH ER ES ET
FI FJ FK FM FO FR
GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY
HK HM HN HR HT HU
ID IE IL IM IN IO IQ IR IS IT
JE JM JO JP
KE KG KH KI KM KN KP KR KW KY KZ
LA LB LC LI LK LR LS LT LU LV LY
MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ
NA NC NE NF NG NI NL NO NP NR NU NZ
OM
PA PE PF PG PH PK PL PM PN PR PS PT PW PY
QA
RE RO RS RU RW
SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ
TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ
UA UG UM US UY UZ
VA VC VE VG VI VN VU
WF WS
YE YT
ZA ZM ZW
`;

export const TARGET_COUNTRY_CODES: readonly string[] = ISO_3166_ALPHA2.trim().split(/\s+/);

const TARGET_COUNTRY_CODE_SET = new Set(TARGET_COUNTRY_CODES);

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

export function countryName(code: string): string {
	const upper = code.trim().toUpperCase();
	try {
		return regionNames.of(upper) ?? upper;
	} catch {
		return upper;
	}
}

export function targetCountryOptions(): { value: string; label: string }[] {
	return TARGET_COUNTRY_CODES.map((code) => ({ value: code, label: countryName(code) })).sort((a, b) =>
		a.label.localeCompare(b.label, "en"),
	);
}

export type NormalizeTargetCountriesResult = { ok: true; countries: string[] } | { ok: false; error: string };

export function normalizeTargetCountries(codes: string[]): NormalizeTargetCountriesResult {
	const countries: string[] = [];
	const seen = new Set<string>();
	const invalid: string[] = [];

	for (const raw of codes) {
		const code = raw.trim().toUpperCase();
		if (!code) continue;
		if (!TARGET_COUNTRY_CODE_SET.has(code)) {
			invalid.push(raw.trim() || raw);
			continue;
		}
		if (seen.has(code)) continue;
		seen.add(code);
		countries.push(code);
	}

	if (invalid.length > 0) {
		return { ok: false, error: `Invalid country code(s): ${invalid.join(", ")}` };
	}
	return { ok: true, countries };
}

/**
 * Country to put on a provider request. Blank stays unscoped. Any other value
 * must already be a code `normalizeTargetCountries` would accept, or the run
 * fails instead of being collected without a country.
 */
export function providerCountry(country: string | null | undefined): string | null {
	if (country == null) return null;
	const trimmed = country.trim();
	if (!trimmed) return null;
	const code = trimmed.toUpperCase();
	if (!TARGET_COUNTRY_CODE_SET.has(code)) {
		throw new Error(`Invalid country code: ${trimmed}`);
	}
	return code;
}
