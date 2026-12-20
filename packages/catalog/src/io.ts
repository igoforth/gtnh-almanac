import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CatalogError } from "./discover.ts";
import { Catalog, Overrides, type Release } from "./schema.ts";

export const VERSIONS_URL = "https://www.gtnewhorizons.com/versions.json";
export const RELEASES_FILE = "releases.json";
export const OVERRIDES_FILE = "overrides.json";

/** Fixed key order, two-space indent, trailing newline: the same catalog always gives the same bytes. */
export function serializeCatalog(releases: readonly Release[]): string {
	const ordered = releases.map((r) => ({
		id: r.id,
		label: r.label,
		channel: r.channel,
		line: r.line,
		date: r.date,
		maxJava: r.maxJava,
		jdk: r.jdk,
		status: r.status,
		reason: r.reason,
		server: { url: r.server.url, size: r.server.size, sha256: r.server.sha256 },
		client: { url: r.client.url, size: r.client.size, sha256: r.client.sha256 },
		manifest: r.manifest,
		translations: r.translations,
		languages: r.languages,
	}));
	return `${JSON.stringify(ordered, null, 2)}\n`;
}

export function parseCatalog(text: string, source = RELEASES_FILE): Release[] {
	const parsed = Catalog.safeParse(JSON.parse(text));
	if (!parsed.success)
		throw new CatalogError(`${source} is invalid:\n${parsed.error.message}`);
	return parsed.data;
}

/** The releases recorded in `<dir>/releases.json`; empty when the file does not exist yet. */
export async function readCatalog(dir: string): Promise<Release[]> {
	const path = join(dir, RELEASES_FILE);
	const text = await readFile(path, "utf8").catch(
		(error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return null;
			throw error;
		},
	);
	return text === null ? [] : parseCatalog(text, path);
}

export async function readOverrides(dir: string): Promise<Overrides> {
	const path = join(dir, OVERRIDES_FILE);
	const parsed = Overrides.safeParse(JSON.parse(await readFile(path, "utf8")));
	if (!parsed.success)
		throw new CatalogError(`${path} is invalid:\n${parsed.error.message}`);
	return parsed.data;
}

/** Writes `<dir>/releases.json` through a rename; returns `false` when the bytes are unchanged. */
export async function writeCatalog(
	dir: string,
	releases: readonly Release[],
): Promise<boolean> {
	const path = join(dir, RELEASES_FILE);
	const text = serializeCatalog(releases);
	const current = await readFile(path, "utf8").catch(() => null);
	if (current === text) return false;
	await writeFile(`${path}.part`, text);
	await rename(`${path}.part`, path);
	return true;
}

/** versions.json from a local file, or from the site when `from` is undefined. */
export async function loadUpstream(from: string | undefined): Promise<unknown> {
	if (from !== undefined) return JSON.parse(await readFile(from, "utf8"));
	const response = await fetch(VERSIONS_URL, {
		headers: { accept: "application/json", "user-agent": "gtnh-almanac" },
	});
	if (!response.ok)
		throw new CatalogError(`GET ${VERSIONS_URL}: HTTP ${response.status}`);
	return response.json();
}
