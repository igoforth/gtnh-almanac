import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CatalogError, discover } from "../src/discover.ts";
import { parseCatalog, serializeCatalog } from "../src/io.ts";
import { Overrides, type Release } from "../src/schema.ts";

const upstream: Record<string, unknown> = JSON.parse(
	readFileSync(
		join(import.meta.dirname, "fixtures", "versions.sample.json"),
		"utf8",
	),
);

const overrides: Overrides = Overrides.parse({
	enabledFrom: "2.9.3",
	releases: {
		"2.5.0-rc-1": {
			server:
				"https://downloads.example/ServerPacks/betas/GT_New_Horizons_2.5.0-RC-1_Server_Java_17-21.zip",
			client:
				"https://downloads.example/Multi_mc_downloads/betas/GT_New_Horizons_2.5.0-RC-1_Java_17-21.zip",
			note: "the versions.json URLs 404",
		},
		"april-fools-2025": { status: "excluded", reason: "joke edition" },
	},
	disableMods: [],
});

const first = discover({ upstream, overrides, existing: [] });
const byId = (releases: readonly Release[], id: string) => {
	const release = releases.find((r) => r.id === id);
	if (release === undefined) throw new Error(`no release ${id}`);
	return release;
};

describe("discover", () => {
	it("writes every entry in version order, non-versions last", () => {
		expect(first.releases.map((r) => r.id)).toEqual([
			"2.4.0",
			"2.4.1",
			"2.5.0-rc-1",
			"2.8.0-rc-1",
			"2.8.4",
			"2.9.0-beta-3",
			"2.9.0-rc-1",
			"2.9.0",
			"2.9.3",
			"2.10.0-beta-1",
			"april-fools-2025",
		]);
		expect(first.report.added).toEqual(first.releases.map((r) => r.id));
	});

	it("assigns a status to every entry, with a reason unless active", () => {
		const statuses = Object.fromEntries(
			first.releases.map((r) => [r.id, r.status]),
		);
		expect(statuses).toEqual({
			"2.4.0": "pending",
			"2.4.1": "pending",
			"2.5.0-rc-1": "pending",
			"2.8.0-rc-1": "on-demand",
			"2.8.4": "pending",
			"2.9.0-beta-3": "on-demand",
			"2.9.0-rc-1": "on-demand",
			"2.9.0": "pending",
			"2.9.3": "active",
			"2.10.0-beta-1": "active",
			"april-fools-2025": "excluded",
		});
		for (const r of first.releases)
			expect(r.reason === null).toBe(r.status === "active");
		expect(byId(first.releases, "2.9.0-rc-1").reason).toBe(
			"line 2.9 has shipped stable 2.9.0",
		);
		expect(byId(first.releases, "april-fools-2025").reason).toBe(
			"joke edition",
		);
	});

	it("derives channel, line, date and JDK", () => {
		const r241 = byId(first.releases, "2.4.1");
		expect([
			r241.channel,
			r241.line,
			r241.date,
			r241.maxJava,
			r241.jdk,
		]).toEqual(["stable", "2.4", "2023-09-25", 20, 17]);
		expect(r241.server.url).toContain("/betas/");
		expect(byId(first.releases, "2.8.0-rc-1").jdk).toBe(21);
		expect(byId(first.releases, "2.8.4").jdk).toBe(25);
		expect(byId(first.releases, "2.9.3").jdk).toBe(25);
		const fools = byId(first.releases, "april-fools-2025");
		expect([fools.label, fools.channel, fools.line]).toEqual([
			"April fools 2025",
			null,
			null,
		]);
	});

	it("applies reviewed URL corrections", () => {
		const rc = byId(first.releases, "2.5.0-rc-1");
		expect(rc.label).toBe("2.5.0-RC1");
		expect(rc.server.url).toContain("2.5.0-RC-1_Server");
		expect(rc.client.url).toContain("2.5.0-RC-1_Java");
	});

	it("gives the same bytes whatever the upstream key order", () => {
		const reversed = Object.fromEntries(Object.entries(upstream).reverse());
		expect(
			serializeCatalog(
				discover({ upstream: reversed, overrides, existing: [] }).releases,
			),
		).toBe(serializeCatalog(first.releases));
	});

	it("is a fixed point: rediscovering its own output changes nothing", () => {
		const again = discover({ upstream, overrides, existing: first.releases });
		expect(serializeCatalog(again.releases)).toBe(
			serializeCatalog(first.releases),
		);
		expect(again.report).toEqual({
			added: [],
			unlisted: [],
			urlChanges: [],
			statusChanges: [],
			unusedOverrides: [],
		});
	});

	it("keeps recorded hashes, sizes and pins across a rediscover", () => {
		const sha = "a".repeat(64);
		const recorded = first.releases.map((r) =>
			r.id === "2.9.3"
				? {
						...r,
						server: { ...r.server, size: 572786303, sha256: sha },
						client: { ...r.client, size: 754596395, sha256: "b".repeat(64) },
						manifest: "DreamAssemblerXXL@0123abc:releases/manifests/2.9.3.json",
						translations: "GTNH-Translations@4567def",
					}
				: r,
		);
		const again = byId(
			discover({ upstream, overrides, existing: recorded }).releases,
			"2.9.3",
		);
		expect(again.server).toMatchObject({ size: 572786303, sha256: sha });
		expect(again.client).toMatchObject({
			size: 754596395,
			sha256: "b".repeat(64),
		});
		expect(again.manifest).toBe(
			"DreamAssemblerXXL@0123abc:releases/manifests/2.9.3.json",
		);
		expect(again.translations).toBe("GTNH-Translations@4567def");
	});

	it("reports an upstream URL change and keeps the hash for mirror to verify", () => {
		const sha = "c".repeat(64);
		const recorded = first.releases.map((r) =>
			r.id === "2.9.3"
				? {
						...r,
						server: {
							url: "https://downloads.example/old.zip",
							size: 1,
							sha256: sha,
						},
					}
				: r,
		);
		const result = discover({ upstream, overrides, existing: recorded });
		expect(result.report.urlChanges).toEqual([
			{
				id: "2.9.3",
				side: "server",
				from: "https://downloads.example/old.zip",
				to: byId(first.releases, "2.9.3").server.url,
			},
		]);
		expect(byId(result.releases, "2.9.3").server.sha256).toBe(sha);
	});

	it("keeps a release that versions.json stopped listing", () => {
		const { "2.8.4": _dropped, ...rest } = upstream;
		const result = discover({
			upstream: rest,
			overrides,
			existing: first.releases,
		});
		expect(result.report.unlisted).toEqual(["2.8.4"]);
		expect(byId(result.releases, "2.8.4")).toEqual(
			byId(first.releases, "2.8.4"),
		);
		expect(byId(result.releases, "2.8.0-rc-1").status).toBe("on-demand");
	});

	it("reports status changes when enabledFrom moves down", () => {
		const result = discover({
			upstream,
			overrides: { ...overrides, enabledFrom: "2.9.0" },
			existing: first.releases,
		});
		expect(result.report.statusChanges).toEqual([
			{ id: "2.9.0", from: "pending", to: "active" },
		]);
	});

	it("reports overrides that match no release", () => {
		const extra = Overrides.parse({
			...overrides,
			releases: {
				...overrides.releases,
				"2.3.7": { status: "excluded", reason: "x" },
			},
		});
		expect(
			discover({ upstream, overrides: extra, existing: [] }).report
				.unusedOverrides,
		).toEqual(["2.3.7"]);
	});

	it("fails on an entry it cannot read, naming the label", () => {
		const broken = {
			...upstream,
			"2.9.4": {
				title: "Stable release",
				releaseDate: "2027-01-01",
				maxJavaVersion: 26,
			},
		};
		expect(() =>
			discover({ upstream: broken, overrides, existing: [] }),
		).toThrow(CatalogError);
		expect(() =>
			discover({ upstream: broken, overrides, existing: [] }),
		).toThrow(/"2\.9\.4"/);
	});

	it("fails when two labels map to one id", () => {
		const twice = { ...upstream, "2.9.0-rc-1": upstream["2.9.0-RC-1"] };
		expect(() =>
			discover({ upstream: twice, overrides, existing: [] }),
		).toThrow(/both map to release id 2\.9\.0-rc-1/);
	});
});

describe("catalog file", () => {
	it("round-trips through its schema", () => {
		const text = serializeCatalog(first.releases);
		expect(serializeCatalog(parseCatalog(text))).toBe(text);
	});

	it("rejects an override status without a reason", () => {
		expect(
			Overrides.safeParse({
				...overrides,
				releases: { "2.9.0": { status: "excluded" } },
			}).success,
		).toBe(false);
	});
});
