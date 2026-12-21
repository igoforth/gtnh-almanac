import {
	channelOf,
	compareStrings,
	compareVersions,
	lineOf,
	parseVersion,
	slugId,
	type Version,
	versionId,
} from "@gtnh-almanac/schema";
import { z } from "zod";
import { jdkFor } from "./jdk.ts";
import { assignStatus } from "./policy.ts";
import {
	type Overrides,
	type Release,
	type Status,
	UpstreamEntry,
} from "./schema.ts";

export class CatalogError extends Error {
	override name = "CatalogError";
}

export interface DiscoverInput {
	/** The parsed body of versions.json. */
	upstream: unknown;
	overrides: Overrides;
	/** The current `catalog/releases.json`; recorded hashes, sizes and pins carry over from it. */
	existing: readonly Release[];
}

export interface UrlChange {
	id: string;
	side: "server" | "client";
	from: string;
	to: string;
}

export interface StatusChange {
	id: string;
	from: Status;
	to: Status;
}

export interface DiscoverReport {
	added: string[];
	/** Catalogued releases that versions.json no longer lists; they are kept as recorded. */
	unlisted: string[];
	urlChanges: UrlChange[];
	statusChanges: StatusChange[];
	/** Override keys that match no release. */
	unusedOverrides: string[];
}

export interface DiscoverResult {
	releases: Release[];
	report: DiscoverReport;
}

interface Source {
	id: string;
	label: string;
	version: Version | null;
	date: string;
	maxJava: number;
	server: string;
	client: string;
}

/** Turns versions.json into catalog entries, merged with what the catalog already records. */
export function discover({
	upstream,
	overrides,
	existing,
}: DiscoverInput): DiscoverResult {
	const previous = new Map(existing.map((r) => [r.id, r]));
	const listed = readUpstream(upstream);
	const sources = new Map<string, Source>();

	for (const source of listed) {
		const clash = sources.get(source.id);
		if (clash !== undefined) {
			throw new CatalogError(
				`versions.json labels "${clash.label}" and "${source.label}" both map to release id ${source.id}`,
			);
		}
		sources.set(source.id, source);
	}
	const unlisted: string[] = [];
	for (const record of existing) {
		// The daily slot comes from GitHub, not versions.json (`discover --daily`); it passes through unchanged.
		if (record.channel === "daily") continue;
		if (sources.has(record.id)) continue;
		unlisted.push(record.id);
		sources.set(record.id, {
			id: record.id,
			label: record.label,
			version: parseVersion(record.label),
			date: record.date,
			maxJava: record.maxJava,
			server: record.server.url,
			client: record.client.url,
		});
	}

	const enabledFrom = parseVersion(overrides.enabledFrom);
	if (enabledFrom === null)
		throw new CatalogError(
			`enabledFrom ${overrides.enabledFrom} is not a version`,
		);
	const versions = [...sources.values()].flatMap((s) =>
		s.version === null ? [] : [s.version],
	);

	const report: DiscoverReport = {
		added: [],
		unlisted: unlisted.sort(),
		urlChanges: [],
		statusChanges: [],
		unusedOverrides: Object.keys(overrides.releases)
			.filter((id) => !sources.has(id))
			.sort(),
	};

	const releases: Release[] = [];
	for (const source of sources.values()) {
		const override = overrides.releases[source.id];
		const jdk = jdkFor(source.maxJava);
		if (jdk === null)
			throw new CatalogError(
				`${source.id}: maxJavaVersion ${source.maxJava} has no LTS JDK ≥ 17`,
			);
		const { status, reason } = assignStatus(
			source.version,
			versions,
			enabledFrom,
			override,
		);
		const recorded = previous.get(source.id);
		const server = override?.server ?? source.server;
		const client = override?.client ?? source.client;

		releases.push({
			id: source.id,
			label: source.label,
			channel: source.version === null ? null : channelOf(source.version),
			line: source.version === null ? null : lineOf(source.version),
			date: source.date,
			maxJava: source.maxJava,
			jdk,
			status,
			reason,
			server: {
				url: server,
				size: recorded?.server.size ?? null,
				sha256: recorded?.server.sha256 ?? null,
			},
			client: {
				url: client,
				size: recorded?.client.size ?? null,
				sha256: recorded?.client.sha256 ?? null,
			},
			manifest: recorded?.manifest ?? null,
			translations: recorded?.translations ?? null,
			languages: [...(override?.languages ?? [])].sort(),
		});

		if (recorded === undefined) {
			report.added.push(source.id);
			continue;
		}
		if (recorded.server.url !== server)
			report.urlChanges.push({
				id: source.id,
				side: "server",
				from: recorded.server.url,
				to: server,
			});
		if (recorded.client.url !== client)
			report.urlChanges.push({
				id: source.id,
				side: "client",
				from: recorded.client.url,
				to: client,
			});
		if (recorded.status !== status)
			report.statusChanges.push({
				id: source.id,
				from: recorded.status,
				to: status,
			});
	}

	releases.sort(compareReleases);
	releases.push(...existing.filter((r) => r.channel === "daily"));
	const order = new Map(releases.map((r, i) => [r.id, i]));
	const byOrder = (a: { id: string }, b: { id: string }) =>
		(order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
	report.added.sort((a, b) => byOrder({ id: a }, { id: b }));
	report.urlChanges.sort(byOrder);
	report.statusChanges.sort(byOrder);
	return { releases, report };
}

/** Version order (DESIGN §15.3); labels that are not versions follow, by id. */
export function compareReleases(
	a: Pick<Release, "id" | "label">,
	b: Pick<Release, "id" | "label">,
): number {
	const va = parseVersion(a.label);
	const vb = parseVersion(b.label);
	if (va !== null && vb !== null) return compareVersions(va, vb);
	if (va !== null) return -1;
	if (vb !== null) return 1;
	return compareStrings(a.id, b.id);
}

function readUpstream(upstream: unknown): Source[] {
	const top = z.record(z.string(), z.unknown()).safeParse(upstream);
	if (!top.success)
		throw new CatalogError(
			"versions.json is not an object keyed by version label",
		);

	const sources: Source[] = [];
	const problems: string[] = [];
	for (const [label, value] of Object.entries(top.data)) {
		const entry = UpstreamEntry.safeParse(value);
		if (!entry.success) {
			problems.push(
				`"${label}": ${z.prettifyError(entry.error).replaceAll("\n", "; ")}`,
			);
			continue;
		}
		const version = parseVersion(label);
		const id = version === null ? slugId(label) : versionId(version);
		if (id === "") {
			problems.push(`"${label}": the label gives an empty release id`);
			continue;
		}
		sources.push({
			id,
			label,
			version,
			date: entry.data.releaseDate.replaceAll("/", "-"),
			maxJava: entry.data.maxJavaVersion,
			server: entry.data.server.java17_2XUrl,
			client: entry.data.mmc.java17_2XUrl,
		});
	}
	if (problems.length > 0)
		throw new CatalogError(
			`versions.json has entries the catalog cannot read:\n  ${problems.join("\n  ")}`,
		);
	return sources;
}
