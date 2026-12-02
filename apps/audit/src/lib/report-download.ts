export type BrowserDownloadHandle = {
	cleanup: () => void;
};

export function triggerBrowserDownload(blob: Blob, filename: string, revokeAfterMs = 60_000): BrowserDownloadHandle {
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = filename;
	anchor.rel = "noopener";
	document.body.append(anchor);
	anchor.click();
	anchor.remove();

	let revoked = false;
	const revoke = () => {
		if (revoked) return;
		revoked = true;
		URL.revokeObjectURL(url);
	};
	const timer = setTimeout(revoke, revokeAfterMs);
	const onPageHide = () => revoke();
	window.addEventListener("pagehide", onPageHide, { once: true });

	return {
		cleanup: () => {
			clearTimeout(timer);
			window.removeEventListener("pagehide", onPageHide);
			revoke();
		},
	};
}
