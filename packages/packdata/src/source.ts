import { DatabaseSync } from "node:sqlite";
import {
	APPLICATION_ID,
	SCHEMA_VERSION,
	type SubjectKind,
} from "@gtnh-almanac/schema";

/** The primary language of every row (DESIGN §12.5), and the fallback for every other one. */
export const PRIMARY_LANG = "en_US";

/**
 * SQL list of the registry families that packdata leaves out: their NEI pages are in it already, in the form the
 * brain reads, and these rows would list the same recipes twice.
 */
export const FAMILIES_ON_NEI_PAGES = "('thaumcraft', 'bees', 'crops', 'mobs')";

/** `<registry>@<meta>` back into its parts; the meta is after the last `@`. */
export function parseItemKey(key: string): { registry: string; meta: number } {
	const at = key.lastIndexOf("@");
	if (at <= 0) throw new Error(`not an item key: ${key}`);
	return { registry: key.slice(0, at), meta: Number(key.slice(at + 1)) };
}

/** Opens a release database read-only and checks it is one this emitter knows (DESIGN §16 "Open"). */
export function openDatabase(path: string): DatabaseSync {
	const db = new DatabaseSync(path, { readOnly: true });
	try {
		const app = db.prepare("PRAGMA application_id").get() as {
			application_id: number;
		};
		const version = db.prepare("PRAGMA user_version").get() as {
			user_version: number;
		};
		if (app.application_id !== APPLICATION_ID)
			throw new Error(
				`${path} is not a gtnh-almanac database (application_id ${app.application_id})`,
			);
		if (version.user_version !== SCHEMA_VERSION)
			throw new Error(
				`${path} has schema ${version.user_version}; this emitter reads schema ${SCHEMA_VERSION}`,
			);
		return db;
	} catch (error) {
		db.close();
		throw error;
	}
}

function datasetOf(db: DatabaseSync): Record<string, string> {
	const rows = db.prepare("SELECT key, value FROM dataset").all() as {
		key: string;
		value: string;
	}[];
	return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

function hasTable(db: DatabaseSync, name: string): boolean {
	return (
		db
			.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
			.get(name) !== undefined
	);
}

export interface Subject {
	kind: SubjectKind;
	key: string;
}

/**
 * One release build as the emitter reads it: both databases, their `dataset` rows, every subject, and display
 * names in the chosen language with en_US as the fallback.
 */
export class Source {
	readonly data: DatabaseSync;
	readonly images: DatabaseSync | null;
	readonly dataset: Readonly<Record<string, string>>;
	readonly imagesDataset: Readonly<Record<string, string>> | null;
	readonly lang: string;
	/** Subject id → kind and key. */
	readonly subjects = new Map<number, Subject>();
	/** Item key (`registry@meta`) → subject id. */
	readonly itemIds = new Map<string, number>();
	/** Subjects with a name in `lang` itself, not through the fallback. */
	readonly ownLangNames: number;
	private readonly names = new Map<number, string>();
	private readonly english = new Map<number, string>();

	constructor(dataPath: string, imagesPath: string | null, lang: string) {
		this.lang = lang;
		this.data = openDatabase(dataPath);
		this.images = imagesPath === null ? null : openDatabase(imagesPath);
		this.dataset = datasetOf(this.data);
		this.imagesDataset = this.images === null ? null : datasetOf(this.images);
		const release = this.dataset.release;
		if (release === undefined) throw new Error(`${dataPath} names no release`);
		if (
			this.imagesDataset !== null &&
			(this.imagesDataset.release !== release ||
				this.imagesDataset.build_key !== this.dataset.build_key)
		)
			throw new Error(
				`${imagesPath} belongs to ${this.imagesDataset.release} build ${this.imagesDataset.build_key}, not ${release} build ${this.dataset.build_key}`,
			);

		for (const row of this.data
			.prepare("SELECT id, kind, key FROM subjects")
			.iterate() as Iterable<{ id: number; kind: SubjectKind; key: string }>) {
			this.subjects.set(row.id, { kind: row.kind, key: row.key });
			if (row.kind === "item") this.itemIds.set(row.key, row.id);
		}
		let own = 0;
		for (const row of this.data
			.prepare(
				"SELECT subject, lang, name FROM names WHERE lang IN (?, ?) AND name <> ''",
			)
			.iterate(lang, PRIMARY_LANG) as Iterable<{
			subject: number;
			lang: string;
			name: string;
		}>) {
			if (row.lang === lang) {
				this.names.set(row.subject, row.name);
				own++;
			}
			if (row.lang === PRIMARY_LANG) this.english.set(row.subject, row.name);
		}
		this.ownLangNames = own;
	}

	get release(): string {
		return this.dataset.release as string;
	}

	/** The subject's display name in the chosen language, else in en_US. */
	name(subject: number): string | undefined {
		return this.names.get(subject) ?? this.english.get(subject);
	}

	/** The subject's en_US name. */
	englishName(subject: number): string | undefined {
		return this.english.get(subject);
	}

	subject(id: number): Subject {
		const s = this.subjects.get(id);
		if (s === undefined) throw new Error(`no subject ${id}`);
		return s;
	}

	hasTable(name: string, db: "data" | "images" = "data"): boolean {
		const target = db === "data" ? this.data : this.images;
		return target !== null && hasTable(target, name);
	}

	close(): void {
		this.data.close();
		this.images?.close();
	}
}
