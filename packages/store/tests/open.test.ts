import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_STORE, FileStore, openStore, S3Store } from "../src/index.ts";
import { BUCKET, type FakeS3, startFakeS3 } from "./fake-s3.ts";
import { fakeEnv } from "./helpers.ts";

const rootOf = (url: string | undefined, env = {}) =>
	(openStore(url, env) as FileStore).root;

describe("openStore", () => {
	it("resolves file:// paths against the working directory and file:/// paths as absolute", () => {
		expect(rootOf("file://.almanac/store")).toBe(resolve(".almanac/store"));
		expect(rootOf("file:///srv/almanac")).toBe("/srv/almanac");
	});

	it("falls back to ALMANAC_STORE, then to the default", () => {
		expect(rootOf(undefined)).toBe(
			resolve(DEFAULT_STORE.slice("file://".length)),
		);
		expect(rootOf(undefined, { ALMANAC_STORE: "" })).toBe(
			resolve(".almanac/store"),
		);
		expect(rootOf(undefined, { ALMANAC_STORE: "file:///tmp/s" })).toBe(
			"/tmp/s",
		);
		expect(rootOf("file:///tmp/t", { ALMANAC_STORE: "file:///tmp/s" })).toBe(
			"/tmp/t",
		);
	});

	it("rejects URLs it cannot open", () => {
		for (const url of ["s3://bucket", ".almanac/store", "constructor://bucket"])
			expect(() => openStore(url, {}), url).toThrow(/unsupported store URL/);
		expect(() => openStore("file://", {})).toThrow(/no directory/);
		expect(() => openStore("r2://Not_A_Bucket", {})).toThrow(
			/expected r2:\/\/<bucket>/,
		);
		expect(() => openStore("cffs://a/b", {})).toThrow(
			/expected cffs:\/\/<bucket>/,
		);
	});

	it("names every missing variable at open time, before any request", () => {
		expect(() => openStore("r2://gtnh-almanac", {})).toThrow(
			"r2://gtnh-almanac needs R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY in the environment",
		);
		expect(() =>
			openStore("r2://gtnh-almanac", {
				R2_ACCOUNT_ID: "abc",
				R2_ACCESS_KEY_ID: "",
				R2_SECRET_ACCESS_KEY: "s",
			}),
		).toThrow(/needs R2_ACCESS_KEY_ID in/);
		expect(() => openStore("cffs://gtnh-almanac", {})).toThrow(
			"cffs://gtnh-almanac needs CFFS_GATEWAY_URL, CFFS_S3_ACCESS_KEY_ID, CFFS_S3_SECRET_ACCESS_KEY in the environment",
		);
		// The R2 variables do not stand in for cloudflare-fs's, nor the other way round.
		expect(() =>
			openStore("cffs://gtnh-almanac", {
				R2_ENDPOINT: "http://127.0.0.1:9000",
				R2_ACCESS_KEY_ID: "k",
				R2_SECRET_ACCESS_KEY: "s",
			}),
		).toThrow(/needs CFFS_GATEWAY_URL/);
	});

	it("refuses endpoints and account ids that are not what they claim", () => {
		const r2Keys = { R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s" };
		expect(() =>
			openStore("r2://gtnh-almanac", {
				...r2Keys,
				R2_ACCOUNT_ID: "abc/evil.example",
			}),
		).toThrow(/is not an account id/);
		expect(() =>
			openStore("r2://gtnh-almanac", { ...r2Keys, R2_ENDPOINT: "ftp://x" }),
		).toThrow(/R2_ENDPOINT must be an http\(s\) URL/);
		expect(() =>
			openStore("cffs://gtnh-almanac", {
				CFFS_GATEWAY_URL: "cffs-edge.example.workers.dev",
				CFFS_S3_ACCESS_KEY_ID: "k",
				CFFS_S3_SECRET_ACCESS_KEY: "s",
			}),
		).toThrow(/CFFS_GATEWAY_URL must be an http\(s\) URL/);
	});

	it("opens r2://<bucket> from an account id", () => {
		const store = openStore("r2://gtnh-almanac/", {
			R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
			R2_ACCESS_KEY_ID: "k",
			R2_SECRET_ACCESS_KEY: "s",
		});
		expect(store).toBeInstanceOf(S3Store);
		expect(store.url).toBe("r2://gtnh-almanac");
	});

	describe("against an S3 endpoint", () => {
		let s3: FakeS3;
		beforeEach(async () => {
			s3 = await startFakeS3();
		});
		afterEach(() => s3.close());

		it.each(["r2", "cffs"] as const)(
			"%s://<bucket> sends signed path-style requests to the endpoint its variables name",
			async (scheme) => {
				const store = openStore(`${scheme}://${BUCKET}`, fakeEnv(s3)[scheme]);
				expect(store.url).toBe(`${scheme}://${BUCKET}`);
				await store.verify();
				await store.put("pointers/2.9.3.json", "{}\n");
				expect(s3.objects.get("pointers/2.9.3.json")?.toString()).toBe("{}\n");
				expect(await store.list("pointers/")).toEqual([
					{ key: "pointers/2.9.3.json", size: 3 },
				]);
				expect(s3.requests.map((r) => [r.op, r.key, r.status])).toEqual([
					["HeadBucket", null, 200],
					["PutObject", "pointers/2.9.3.json", 200],
					["ListObjectsV2", null, 200],
				]);
			},
		);
	});
});
