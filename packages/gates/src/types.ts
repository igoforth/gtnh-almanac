import type { BuildKeys, BuildReport } from "@gtnh-almanac/build";

/** The stage keys of one build (DESIGN §10). */
export interface RunKeys {
	packKey: string;
	gameKey: string;
	staticKey: string;
	buildKey: string;
}

/** A published build a candidate is judged against: S, the same release, or P, the previous release (DESIGN §14). */
export interface Baseline {
	release: string;
	runKeys: RunKeys;
	/** The `PRAGMA user_version` the build was written with. */
	userVersion: number;
	report: BuildReport;
	keys: BuildKeys;
}

/** The build being judged. */
export interface Candidate extends Baseline {
	/** The new `data.sqlite`, uncompressed and local. */
	dbPath: string;
	/** The new `images.sqlite`, uncompressed and local; G8 opens it too when given. */
	imagesPath?: string;
}

export type GateId = "G1" | "G2" | "G3" | "G4" | "G5" | "G7" | "G8";

/** One failing check. `subject` is what an acknowledgement matches on; `detail` holds counts, keys and names only. */
export interface Failure {
	subject: string;
	detail: string;
}

export interface GateResult {
	gate: GateId;
	/** A failing hard gate keeps the build from being published. */
	hard: boolean;
	status: "pass" | "fail" | "skip" | "acknowledged";
	/** One line of counts; it goes to public Actions logs. */
	summary: string;
	/** Failures, acknowledged failures and notes, one per line; counts, keys and names only. */
	details: string[];
	/** Every failing check before acknowledgements apply; empty when none failed. */
	failures: Failure[];
}
