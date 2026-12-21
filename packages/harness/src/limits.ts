/** Supervision limits per phase, in milliseconds (DESIGN §11.5). Outside shape/: they decide when we give up, not what the game sees. */
export const LIMITS = {
	serverReady: 15 * 60_000,
	serverDone: 45 * 60_000,
	serverStop: 3 * 60_000,
	/** Launch to `ready`: the client joined and NEI finished loading. */
	clientReady: 30 * 60_000,
	clientDone: 120 * 60_000,
	/** `done` to exit: the exporter shuts the client down itself, with a 90 s watchdog. */
	clientStop: 3 * 60_000,
} as const;

/** Log lines that mean the run is lost (the oracle's fail-fast patterns). */
export const FAIL_FAST = [
	/Fatal errors were detected during the transition/,
	/Minecraft ran into a problem! Report saved to:/,
	/---- Minecraft Crash Report ----/,
	/Caught exception from/,
];

export const OUT_OF_MEMORY = /java\.lang\.OutOfMemoryError/;
