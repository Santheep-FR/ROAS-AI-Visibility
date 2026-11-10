import { CLIENT_PORTAL_PATH } from "./cookie";

export function buildShareUrl(baseUrl: string, token: string): string {
	return `${baseUrl.replace(/\/+$/, "")}${CLIENT_PORTAL_PATH}/${token}`;
}
