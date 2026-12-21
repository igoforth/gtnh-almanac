import { describe, expect, it } from "vitest";
import { dailyRelease, withDaily } from "../src/daily.ts";
import { CatalogError, discover } from "../src/discover.ts";
import type { Release } from "../src/schema.ts";

const asset = (name: string, size = 1000) => ({
	name,
	size,
	browser_download_url: `https://github.com/GTNewHorizons/GTNH-Daily-Builds/releases/download/t/${encodeURIComponent(name)}`,
});
/** The shape of GitHub's release record for `daily-2026-12-20+905` (checked 2026-12-21), with synthetic sizes. */
const upstream = (tag = "daily-2026-12-20+905") => ({
	tag_name: tag,
	published_at: "2026-12-20T12:55:13Z",
	assets: [
		asset(`GTNH-${tag}-android-java17-26.mrpack`),
		asset(`gtnh-${tag}-manifest.json.zip`),
		asset(`GTNH-${tag}-mmcprism-java17-26.zip`, 2000),
		asset(`GTNH-${tag}-mmcprism-java8.zip`),
		asset(`GTNH-${tag}-server-java17-26.zip`, 3000),
		asset(`GTNH-${tag}-server-java8.zip`),
	],
});

describe("the rolling daily entry", () => {
	it("takes the java17+ server and Prism zips and the newest LTS JDK they allow", () => {
		const d = dailyRelease(upstream(), undefined);
		expect(d).toMatchObject({
			id: "daily",
			label: "daily-2026-12-20+905",
			channel: "daily",
			status: "on-demand",
			date: "2026-12-20",
			maxJava: 26,
			jdk: 25,
		});
		expect(d.server).toMatchObject({ size: 3000, sha256: null });
		expect(d.server.url).toMatch(/-server-java17-26\.zip$/);
		expect(d.client).toMatchObject({ size: 2000, sha256: null });
		expect(d.client.url).toMatch(/-mmcprism-java17-26\.zip$/);
	});

	it("keeps recorded hashes for the same tag and drops them for a new one", () => {
		const first = dailyRelease(upstream(), undefined);
		const mirrored: Release = {
			...first,
			server: { ...first.server, sha256: "a".repeat(64) },
			client: { ...first.client, sha256: "b".repeat(64) },
		};
		expect(dailyRelease(upstream(), mirrored).server.sha256).toBe(
			"a".repeat(64),
		);
		expect(
			dailyRelease(upstream("daily-2026-12-27+911"), mirrored).client.sha256,
		).toBeNull();
	});

	it("fails on a release without a java17+ pack", () => {
		const bare = {
			...upstream(),
			assets: upstream().assets.filter(
				(a) => !a.name.includes("server-java17"),
			),
		};
		expect(() => dailyRelease(bare, undefined)).toThrow(CatalogError);
	});

	it("passes through discover unchanged, after the versioned releases", () => {
		const d = dailyRelease(upstream(), undefined);
		const { releases, report } = discover({
			upstream: {},
			overrides: { enabledFrom: "2.9.3", releases: {}, disableMods: [] },
			existing: withDaily([], d),
		});
		expect(releases).toEqual([d]);
		expect(report.unlisted).toEqual([]);
	});
});
