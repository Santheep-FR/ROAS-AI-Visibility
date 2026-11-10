/** The caller's input is wrong; the message is safe to show the administrator. */
export class ShareInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ShareInputError";
	}
}

/** Absent, or not in the caller's organization: the two read the same. */
export class ShareNotFoundError extends Error {
	constructor() {
		super("Client not found");
		this.name = "ShareNotFoundError";
	}
}
