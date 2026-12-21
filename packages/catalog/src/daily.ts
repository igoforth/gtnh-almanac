import { z } from "zod";
import { CatalogError } from "./discover.ts";
import { jdkFor } from "./jdk.ts";
import type { Release } from "./schema.ts";

/** Where upstream publishes its daily packs: a rolling set of about two weeks of releases (DESIGN §15.2). */
export const DAILY_REPO = "GTNewHorizons/GTNH-Daily-Builds";
/** The catalog id of the rolling daily slot. */
export const DAILY_ID = "daily";

const GithubRelease = z.object({
	tag_name: z.string().min(1),
	published_at: z.iso.datetime({ offset: true }),
	assets: z.array(
		z.object({
			name: z.string(),
			size: z.int().positive(),
			browser_download_url: z.url(),
		}),
	),
});

/** The newest daily release of `GTNH-Daily-Builds` from GitHub's REST API; `GH_TOKEN` raises the rate limit. */
export async function fetchLatestDaily(
	token = process.env.GH_TOKEN,
): Promise<unknown> {
	const url = `https://api.github.com/repos/${DAILY_REPO}/releases/latest`;
	const response = await fetch(url, {
		headers: {
			accept: "application/vnd.github+json",
			"user-agent": "gtnh-almanac",
			...(token ? { authorization: `Bearer ${token}` } : {}),
		},
	});
	if (!response.ok)
		throw new CatalogError(`GET ${url}: HTTP ${response.status}`);
	return response.json();
}

/**
 * The `daily` catalog entry for a GitHub release. Asset names follow DAXXL: `GTNH-daily-<date>+<run>-server-java17-<max>.zip`
 * and `…-mmcprism-java17-<max>.zip` (checked 2026-12-21, DESIGN Q7). A recorded hash carries over while the tag is
 * unchanged; a new tag starts unmirrored.
 */
export function dailyRelease(
	upstream: unknown,
	recorded: Release | undefined,
): Release {
	const release = GithubRelease.parse(upstream);
	const pick = (kind: "server" | "mmcprism") => {
		const asset = release.assets.find((a) =>
			new RegExp(`-${kind}-java17-\\d+\\.zip$`).test(a.name),
		);
		if (asset === undefined)
			throw new CatalogError(`${release.tag_name} has no ${kind} java17+ zip`);
		return {
			asset,
			maxJava: Number(/-java17-(\d+)\.zip$/.exec(asset.name)?.[1]),
		};
	};
	const server = pick("server");
	const client = pick("mmcprism");
	const maxJava = Math.min(server.maxJava, client.maxJava);
	const jdk = jdkFor(maxJava);
	if (jdk === null)
		throw new CatalogError(
			`${release.tag_name}: java17-${maxJava} has no LTS JDK ≥ 17`,
		);
	const same = recorded?.label === release.tag_name;
	return {
		id: DAILY_ID,
		label: release.tag_name,
		channel: "daily",
		line: null,
		date: release.published_at.slice(0, 10),
		maxJava,
		jdk,
		status: "on-demand",
		reason:
			"the rolling slot for upstream's newest daily build; daily.yml exports it weekly",
		server: {
			url: server.asset.browser_download_url,
			size: server.asset.size,
			sha256: same ? (recorded?.server.sha256 ?? null) : null,
		},
		client: {
			url: client.asset.browser_download_url,
			size: client.asset.size,
			sha256: same ? (recorded?.client.sha256 ?? null) : null,
		},
		manifest: null,
		translations: null,
		languages: [],
	};
}

/** The catalog with its `daily` entry replaced (or added) at the end. */
export function withDaily(
	releases: readonly Release[],
	daily: Release,
): Release[] {
	return [...releases.filter((r) => r.id !== DAILY_ID), daily];
}
