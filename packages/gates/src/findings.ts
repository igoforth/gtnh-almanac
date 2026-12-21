import { type Acknowledgement, covers } from "./acknowledged.ts";
import type { Failure, GateId, GateResult } from "./types.ts";

/** What one gate found: failing checks by subject, and notes. Every line holds counts, keys and names only. */
export class Findings {
	readonly failures: Failure[] = [];
	readonly notes: string[] = [];

	/** Records a failing check. A second failure of the same subject joins the first, so subjects stay unique. */
	fail(subject: string, detail: string): void {
		const existing = this.failures.find((f) => f.subject === subject);
		if (existing === undefined) this.failures.push({ subject, detail });
		else existing.detail = `${existing.detail}; ${detail}`;
	}

	note(line: string): void {
		this.notes.push(line);
	}
}

export interface Judging {
	release: string;
	buildKey: string;
	acknowledged: readonly Acknowledgement[];
}

/** Applies the acknowledgements to a gate's failures and states the gate's result. */
export function judge(
	gate: GateId,
	findings: Findings,
	summary: string,
	{ release, buildKey, acknowledged }: Judging,
): GateResult {
	const failing: string[] = [];
	const accepted: string[] = [];
	for (const f of findings.failures) {
		const ack = acknowledged.some((a) =>
			covers(a, release, gate, f.subject, buildKey),
		);
		(ack ? accepted : failing).push(`${f.subject}: ${f.detail}`);
	}
	const status =
		findings.failures.length === 0
			? "pass"
			: failing.length === 0
				? "acknowledged"
				: "fail";
	const counts =
		findings.failures.length === 0
			? ""
			: `; ${failing.length} failing, ${accepted.length} acknowledged`;
	return {
		gate,
		hard: true,
		status,
		summary: `${summary}${counts}`,
		details: [
			...failing.map((line) => `fail ${line}`),
			...accepted.map((line) => `acknowledged ${line}`),
			...findings.notes,
		],
		failures: findings.failures.map((f) => ({ ...f })),
	};
}

export function skip(gate: GateId, reason: string): GateResult {
	return {
		gate,
		hard: true,
		status: "skip",
		summary: reason,
		details: [],
		failures: [],
	};
}

/** `0.995` → `99.50%`. */
export const percent = (ratio: number) => `${(ratio * 100).toFixed(2)}%`;

/** A relative change with its sign: `+3.20%`, `-15.01%`. */
export const change = (value: number, base: number) => {
	if (base === 0) return value === 0 ? "+0.00%" : "new";
	const r = (value - base) / base;
	return `${r >= 0 ? "+" : ""}${percent(r)}`;
};

/** The first 12 characters of a build key, enough to name a build in a log line. */
export const short = (key: string) => key.slice(0, 12);

/** `a, b, c and 17 more`, for note lines that could otherwise run to hundreds of keys. */
export function listed(keys: readonly string[], max = 20): string {
	if (keys.length <= max) return keys.join(", ");
	return `${keys.slice(0, max).join(", ")} and ${keys.length - max} more`;
}
