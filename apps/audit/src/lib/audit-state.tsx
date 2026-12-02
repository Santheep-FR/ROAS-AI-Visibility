import { createContext, type ReactNode, useContext, useState } from "react";
import type { AuditState, BrandDetails, BrandProfile, Competitor, DiscoveredPage } from "./audit-types";
import { DEFAULT_PROMPTS } from "./example-prompts";

const initialState: AuditState = {
	brandDetails: {
		websiteUrl: "",
		country: "",
		contactEmail: "",
	},
	brandProfile: null,
	discoveryPage: null,
	competitors: [],
	prompts: [...DEFAULT_PROMPTS],
};

type CompetitorInput = Pick<Competitor, "name" | "websiteUrl">;

type AuditContextValue = {
	state: AuditState;
	updateBrandDetails: (patch: Partial<BrandDetails>) => void;
	setBrandProfile: (profile: BrandProfile | null) => void;
	setDiscoveryPage: (page: DiscoveredPage | null) => void;
	addCompetitor: (competitor: CompetitorInput) => void;
	updateCompetitor: (id: string, patch: Partial<CompetitorInput>) => void;
	removeCompetitor: (id: string) => void;
	addPrompt: (prompt: string) => void;
	updatePrompt: (index: number, prompt: string) => void;
	removePrompt: (index: number) => void;
};

const AuditContext = createContext<AuditContextValue | null>(null);

export function AuditProvider({ children }: Readonly<{ children: ReactNode }>) {
	const [state, setState] = useState<AuditState>(initialState);

	function updateBrandDetails(patch: Partial<BrandDetails>) {
		setState((current) => ({
			...current,
			brandDetails: { ...current.brandDetails, ...patch },
		}));
	}

	function setBrandProfile(profile: BrandProfile | null) {
		setState((current) => ({ ...current, brandProfile: profile }));
	}

	function setDiscoveryPage(page: DiscoveredPage | null) {
		setState((current) => ({ ...current, discoveryPage: page }));
	}

	function addCompetitor(competitor: CompetitorInput) {
		setState((current) => ({
			...current,
			competitors: [...current.competitors, { id: createId(), ...competitor }],
		}));
	}

	function updateCompetitor(id: string, patch: Partial<CompetitorInput>) {
		setState((current) => ({
			...current,
			competitors: current.competitors.map((competitor) =>
				competitor.id === id ? { ...competitor, ...patch } : competitor,
			),
		}));
	}

	function removeCompetitor(id: string) {
		setState((current) => ({
			...current,
			competitors: current.competitors.filter((competitor) => competitor.id !== id),
		}));
	}

	function addPrompt(prompt: string) {
		setState((current) => ({ ...current, prompts: [...current.prompts, prompt] }));
	}

	function updatePrompt(index: number, prompt: string) {
		setState((current) => ({
			...current,
			prompts: current.prompts.map((item, itemIndex) => (itemIndex === index ? prompt : item)),
		}));
	}

	function removePrompt(index: number) {
		setState((current) => ({
			...current,
			prompts: current.prompts.filter((_, itemIndex) => itemIndex !== index),
		}));
	}

	return (
		<AuditContext.Provider
			value={{
				state,
				updateBrandDetails,
				setBrandProfile,
				setDiscoveryPage,
				addCompetitor,
				updateCompetitor,
				removeCompetitor,
				addPrompt,
				updatePrompt,
				removePrompt,
			}}
		>
			{children}
		</AuditContext.Provider>
	);
}

export function useAudit() {
	const context = useContext(AuditContext);

	if (!context) {
		throw new Error("useAudit must be used inside AuditProvider");
	}

	return context;
}

function createId() {
	return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
