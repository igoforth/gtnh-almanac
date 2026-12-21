import { z } from "zod";
import { layout } from "./layout.ts";
import type { Store } from "./store.ts";

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
/** Release ids and run keys become key segments (DESIGN §9.2): no `/`, not empty, `.` or `..`. */
const Segment = z.string().regex(/^(?!\.\.?$)[^/\0]+$/, "a single key segment");

/*
 * Consumers read `index.json` with whatever `almanac pull` they have, so its schemas strip fields they do
 * not know: adding one is not a breaking change. Only the pipeline reads pointers, so `Pointer` stays strict
 * throughout and a stray field is an error.
 */

const storedFile = {
	key: z.string().min(1),
	sha256: Sha256,
	size: z.int().min(0),
};

/** One object a build published: the sha256 and size of the stored (compressed) bytes. */
export const StoredFile = z.object(storedFile);
export type StoredFile = z.infer<typeof StoredFile>;

/** `pointers/<release>.json`: the build a release currently serves (DESIGN §9.2). */
export const Pointer = z.strictObject({
	release: Segment,
	/** The data database's `user_version`. */
	schema: z.int().min(0),
	buildKey: Segment,
	gameKey: Segment,
	staticKey: Segment,
	contentHash: Sha256,
	tableHashes: z.record(z.string(), Sha256),
	files: z.record(z.string(), z.strictObject(storedFile)),
	commit: z.string().min(1),
	builtAt: z.iso.datetime({ offset: true }),
	runner: z.string().min(1),
	/** The build keys this pointer replaced, newest first, for `almanac promote`. */
	previous: z.array(Segment),
});
export type Pointer = z.infer<typeof Pointer>;

/** The catalog statuses of DESIGN §15.2. */
export const INDEX_STATUSES = [
	"active",
	"pending",
	"on-demand",
	"excluded",
] as const;

/** One release in `index.json`; the build fields are `null` until it has a pointer. */
export const IndexEntry = z.object({
	release: Segment,
	status: z.enum(INDEX_STATUSES),
	reason: z.string().nullable(),
	channel: z.enum(["stable", "beta", "daily"]).nullable(),
	schema: z.int().min(0).nullable(),
	buildKey: Segment.nullable(),
	contentHash: Sha256.nullable(),
	files: z.record(z.string(), StoredFile).nullable(),
});
export type IndexEntry = z.infer<typeof IndexEntry>;

/** `index.json`: every release in version order (DESIGN §15.3). */
export const Index = z.object({
	releases: z
		.array(IndexEntry)
		.refine(
			(entries) =>
				new Set(entries.map((e) => e.release)).size === entries.length,
			"each release appears once",
		),
});
export type Index = z.infer<typeof Index>;

function parse<T>(schema: z.ZodType<T>, value: unknown, where: string): T {
	const parsed = schema.safeParse(value);
	if (!parsed.success)
		throw new Error(`${where} is invalid:\n${z.prettifyError(parsed.error)}`);
	return parsed.data;
}

async function readDocument<T>(
	store: Store,
	key: string,
	schema: z.ZodType<T>,
): Promise<T | null> {
	const body = await store.get(key);
	if (body === null) return null;
	const where = `${store.url}/${key}`;
	let json: unknown;
	try {
		json = JSON.parse(body.toString("utf8"));
	} catch (error) {
		throw new Error(`${where} is not JSON: ${(error as Error).message}`);
	}
	return parse(schema, json, where);
}

/** Record keys in code-point order, so the same document always gives the same bytes. */
const sorted = <V>(record: Record<string, V>): Record<string, V> =>
	Object.fromEntries(
		Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
	);

const serialize = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** The release's pointer; `null` before its first publish. */
export async function readPointer(
	store: Store,
	release: string,
): Promise<Pointer | null> {
	const pointer = await readDocument(store, layout.pointer(release), Pointer);
	if (pointer !== null && pointer.release !== release)
		throw new Error(
			`${store.url}/${layout.pointer(release)} names release ${pointer.release}`,
		);
	return pointer;
}

/** Validates the pointer, then writes it in canonical form: schema key order, sorted records. */
export async function writePointer(
	store: Store,
	pointer: Pointer,
): Promise<void> {
	const valid = parse(Pointer, pointer, `pointer for ${pointer.release}`);
	await store.put(
		layout.pointer(valid.release),
		serialize({
			...valid,
			tableHashes: sorted(valid.tableHashes),
			files: sorted(valid.files),
		}),
	);
}

/** `index.json`; `null` before the first index job. */
export function readIndex(store: Store): Promise<Index | null> {
	return readDocument(store, layout.index, Index);
}

/** Validates the index, then writes it in canonical form. Entries keep the caller's (version) order. */
export async function writeIndex(store: Store, index: Index): Promise<void> {
	const valid = parse(Index, index, layout.index);
	await store.put(
		layout.index,
		serialize({
			releases: valid.releases.map((e) => ({
				...e,
				files: e.files === null ? null : sorted(e.files),
			})),
		}),
	);
}
