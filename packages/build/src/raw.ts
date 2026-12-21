import { createReadStream } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { raw } from "@gtnh-almanac/schema";
import { z } from "zod";

export interface RawSideInput {
	side: raw.RawSide;
	dir: string;
	run: raw.Run;
}

export interface CollectorRead<T> {
	records: T[];
	invalid: number;
	/** The first few validation errors, for the report. */
	errors: string[];
}

const exists = (path: string) =>
	access(path).then(
		() => true,
		() => false,
	);

/** A side that does not count: `absent` without a run.json, `unfinished` with one but no `done` marker. */
export interface SideMissing {
	status: "absent" | "unfinished";
	reason: string;
}

/**
 * One side of a raw export. A side counts only when `done` exists (DESIGN §7); when it does not count,
 * why is returned instead.
 */
export async function readSide(
	rawDir: string,
	side: raw.RawSide,
): Promise<RawSideInput | SideMissing> {
	const dir = join(rawDir, side);
	const runPath = join(dir, "run.json");
	if (!(await exists(runPath)))
		return { status: "absent", reason: "the side did not run" };
	if (!(await exists(join(dir, "done"))))
		return { status: "unfinished", reason: "the side wrote no done marker" };
	const parsed = raw.Run.safeParse(JSON.parse(await readFile(runPath, "utf8")));
	if (!parsed.success)
		throw new Error(`${runPath} is invalid: ${z.prettifyError(parsed.error)}`);
	if (parsed.data.side !== side)
		throw new Error(`${runPath} says side ${parsed.data.side}`);
	return { side, dir, run: parsed.data };
}

/** Lines of `<base>.jsonl.gz`, or of `<base>.jsonl` (hand-written fixtures); `null` when neither exists. */
async function openLines(base: string): Promise<AsyncIterable<string> | null> {
	if (await exists(`${base}.jsonl.gz`)) {
		return createInterface({
			input: createReadStream(`${base}.jsonl.gz`).pipe(createGunzip()),
			crlfDelay: Infinity,
		});
	}
	if (await exists(`${base}.jsonl`)) {
		return createInterface({
			input: createReadStream(`${base}.jsonl`),
			crlfDelay: Infinity,
		});
	}
	return null;
}

/** How many validation errors per collector the report keeps. */
export const MAX_ERRORS = 5;

/** Reads and validates one collector's records; invalid rows are counted and left out (gate G2 judges them). */
export async function readCollector<Id extends raw.RawCollectorId>(
	input: RawSideInput,
	id: Id,
): Promise<CollectorRead<raw.RawRecord<Id>>> {
	const collector: raw.RawCollector = raw.RAW_COLLECTORS[id];
	const file = "perLanguage" in collector ? `${id}.${input.run.lang}` : id;
	const lines = await openLines(join(input.dir, file));
	const result: CollectorRead<raw.RawRecord<Id>> = {
		records: [],
		invalid: 0,
		errors: [],
	};
	if (lines === null) return result;

	let lineNo = 0;
	for await (const line of lines) {
		lineNo++;
		if (line.trim() === "") continue;
		let value: unknown;
		try {
			value = JSON.parse(line);
		} catch {
			result.invalid++;
			if (result.errors.length < MAX_ERRORS)
				result.errors.push(`${file}:${lineNo}: not JSON`);
			continue;
		}
		const parsed = collector.record.safeParse(value);
		if (parsed.success) {
			result.records.push(parsed.data as raw.RawRecord<Id>);
		} else {
			result.invalid++;
			if (result.errors.length < MAX_ERRORS) {
				result.errors.push(
					`${file}:${lineNo}: ${z.prettifyError(parsed.error).replaceAll("\n", "; ")}`,
				);
			}
		}
	}
	return result;
}
