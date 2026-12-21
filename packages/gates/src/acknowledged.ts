import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
	canonicalJson,
	compareStrings,
	type Json,
	sha256Hex,
} from "@gtnh-almanac/schema";
import { z } from "zod";
import type { GateResult } from "./types.ts";

/**
 * One reviewed exception in `catalog/acknowledged.json` (DESIGN §14). It turns the failing check of `gate`
 * named `subject` into `acknowledged` for builds of `release`. Each gate documents its subjects. With
 * `untilBuildKey`, it applies to that build only; without it, to every build of the release.
 */
export const Acknowledgement = z.strictObject({
	release: z.string(),
	gate: z.enum(["G1", "G2", "G3", "G4", "G5", "G7", "G8"]),
	subject: z.string(),
	reason: z.string().min(1),
	untilBuildKey: z.string().optional(),
});
export type Acknowledgement = z.infer<typeof Acknowledgement>;

export const ACKNOWLEDGED_FILE = "acknowledged.json";

/** `<catalogDir>/acknowledged.json`, validated. A missing file holds no acknowledgements. */
export async function readAcknowledged(
	catalogDir: string,
): Promise<Acknowledgement[]> {
	const path = join(catalogDir, ACKNOWLEDGED_FILE);
	let text: string;
	try {
		text = await readFile(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	const parsed = z.array(Acknowledgement).safeParse(JSON.parse(text));
	if (!parsed.success)
		throw new Error(`${path} is invalid: ${z.prettifyError(parsed.error)}`);
	return parsed.data;
}

/** Whether `ack` covers the failing check `(gate, subject)` of the build `buildKey` of `release`. */
export function covers(
	ack: Acknowledgement,
	release: string,
	gate: string,
	subject: string,
	buildKey: string,
): boolean {
	return (
		ack.release === release &&
		ack.gate === gate &&
		ack.subject === subject &&
		(ack.untilBuildKey === undefined || ack.untilBuildKey === buildKey)
	);
}

const asJson = (ack: Acknowledgement): Json => ({
	release: ack.release,
	gate: ack.gate,
	subject: ack.subject,
	reason: ack.reason,
	...(ack.untilBuildKey === undefined
		? {}
		: { untilBuildKey: ack.untilBuildKey }),
});

/**
 * sha256 of the canonical JSON of `release`'s entries, sorted, so the order of the file does not matter.
 * The plan compares it with the hash in a rejected report (DESIGN §10, outcome `gate`).
 */
export function acknowledgementsHash(
	acks: readonly Acknowledgement[],
	release: string,
): string {
	const entries = acks
		.filter((a) => a.release === release)
		.map((a) => canonicalJson(asJson(a)))
		.sort(compareStrings);
	return sha256Hex(`[${entries.join(",")}]`);
}

/**
 * One entry per failure of every hard gate, before acknowledgements apply: what `almanac promote` writes to
 * `catalog/acknowledged.json` when the owner promotes a rejected build (DESIGN §14).
 */
export function acknowledgementsFor(
	release: string,
	results: readonly GateResult[],
	reason: string,
	untilBuildKey: string,
): Acknowledgement[] {
	return results
		.filter((r) => r.hard)
		.flatMap((r) =>
			r.failures.map((f) =>
				Acknowledgement.parse({
					release,
					gate: r.gate,
					subject: f.subject,
					reason,
					untilBuildKey,
				}),
			),
		);
}
