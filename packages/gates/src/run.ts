import type { DatabaseSync } from "node:sqlite";
import type { Acknowledgement } from "./acknowledged.ts";
import { messageOf, openReadOnly } from "./database.ts";
import { Findings, judge, skip } from "./findings.ts";
import { completion } from "./gates/completion.ts";
import { consumer } from "./gates/consumer.ts";
import { crossSource } from "./gates/crosssource.ts";
import { integrity } from "./gates/integrity.ts";
import { previousRelease, sameRelease } from "./gates/regression.ts";
import { keyStability, stabilitySkip } from "./gates/stability.ts";
import { readThresholds, type Thresholds } from "./thresholds.ts";
import type { Baseline, Candidate, GateId, GateResult } from "./types.ts";

export interface GateInput {
	candidate: Candidate;
	/** S: the published build of the same release, or `null` when there is none yet. */
	same: Baseline | null;
	/** P: the published build of the previous release (DESIGN §15.3), or `null`. */
	previous: Baseline | null;
	acknowledged: readonly Acknowledgement[];
	thresholds?: Thresholds;
}

interface Found {
	findings: Findings;
	summary: string;
}

const NO_SAME = "no published build of this release (S)";
const NO_PREVIOUS = "no published build of the previous release (P)";
const NO_CLIENT = "no NEI pages to compare: the client side did not count";

/** Runs G1–G5, G7 and G8 on a candidate build, in that order (DESIGN §14). */
export function runGates({
	candidate,
	same,
	previous,
	acknowledged,
	thresholds = readThresholds(),
}: GateInput): GateResult[] {
	const gate = (id: GateId, { findings, summary }: Found) =>
		judge(id, findings, summary, {
			release: candidate.release,
			buildKey: candidate.runKeys.buildKey,
			acknowledged,
		});

	// G1 and G2 read the file; one that does not open or read fails both with the subject `open`.
	const unreadable = (error: unknown): Found => {
		const findings = new Findings();
		findings.fail("open", `cannot open or read: ${messageOf(error)}`);
		return { findings, summary: "the file could not be read" };
	};
	const fromFile = (): GateResult[] => {
		let db: DatabaseSync;
		try {
			db = openReadOnly(candidate.dbPath);
		} catch (error) {
			return [gate("G1", unreadable(error)), gate("G2", unreadable(error))];
		}
		const read = (run: (db: DatabaseSync) => Found): Found => {
			try {
				return run(db);
			} catch (error) {
				return unreadable(error);
			}
		};
		try {
			return [
				gate(
					"G1",
					read((d) => completion(d, thresholds.G1, candidate.report.sides)),
				),
				gate(
					"G2",
					read((d) => integrity(d, candidate, thresholds.G2)),
				),
			];
		} finally {
			db.close();
		}
	};

	const crossChecked = (): GateResult => {
		const found = crossSource(candidate);
		return found === null ? skip("G5", NO_CLIENT) : gate("G5", found);
	};

	const stability = (): GateResult => {
		if (same === null) return skip("G7", NO_SAME);
		const why = stabilitySkip(candidate, same);
		return why === null
			? gate("G7", keyStability(candidate, same, thresholds.G7))
			: skip("G7", why);
	};

	return [
		...fromFile(),
		same === null
			? skip("G3", NO_SAME)
			: gate("G3", sameRelease(candidate, same, thresholds)),
		previous === null
			? skip("G4", NO_PREVIOUS)
			: gate("G4", previousRelease(candidate, previous, thresholds.G4)),
		crossChecked(),
		stability(),
		gate(
			"G8",
			consumer(candidate.dbPath, candidate.userVersion, candidate.imagesPath),
		),
	];
}

/** Whether a build may be published: every hard gate passed, was skipped or is acknowledged. */
export function passed(results: readonly GateResult[]): boolean {
	return results.every((r) => !r.hard || r.status !== "fail");
}
