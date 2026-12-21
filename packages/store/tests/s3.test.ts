import { createHash, randomBytes } from "node:crypto";
import { readFile, truncate, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	ACCESS_KEY_ID,
	type FakeS3,
	PAGE_SIZE,
	startFakeS3,
} from "./fake-s3.ts";
import { s3Store, temp } from "./helpers.ts";

describe("the S3 client", () => {
	let s3: FakeS3;
	beforeEach(async () => {
		s3 = await startFakeS3();
	});
	afterEach(() => s3.close());

	const objectRequests = (method: string, key: string) =>
		s3.requests.filter((r) => r.method === method && r.key === key);

	it("signs every request with SigV4 for region auto and service s3, and asks for the bytes as stored", async () => {
		const store = s3Store(s3);
		await store.put("a/b", "x");
		await store.get("a/b");
		await store.head("a/b");
		await store.list("a/");
		await store.delete("a/b");
		expect(s3.requests.map((r) => [r.method, r.status])).toEqual([
			["PUT", 200],
			["GET", 200],
			["HEAD", 200],
			["GET", 200],
			["DELETE", 204],
		]);
		for (const r of s3.requests) {
			expect(r.headers.authorization).toMatch(
				new RegExp(
					`^AWS4-HMAC-SHA256 Credential=${ACCESS_KEY_ID}/\\d{8}/auto/s3/aws4_request, SignedHeaders=[a-z0-9;-]*host[a-z0-9;-]*, Signature=[0-9a-f]{64}$`,
				),
			);
			expect(r.headers["accept-encoding"]).toBe("identity");
		}
	});

	it("fails at once, without retrying, when the signature is wrong", async () => {
		const store = s3Store(s3, { secretAccessKey: "not-the-secret" });
		await expect(store.get("a")).rejects.toThrow(
			"GET r2://gtnh-almanac/a: HTTP 403 SignatureDoesNotMatch: SignatureDoesNotMatch (fake)",
		);
		expect(s3.requests).toHaveLength(1);
	});

	it("encodes keys per S3 rules, so odd characters survive every operation", async () => {
		const store = s3Store(s3);
		const keys = [
			"odd/a b+c&d=e(1)!*'~é%20#?;:@$,[]",
			"odd/日本語/ü.txt",
			"odd/plus+plus",
		];
		for (const key of keys) await store.put(key, key);
		expect([...s3.objects.keys()].sort()).toEqual([...keys].sort());
		for (const key of keys) {
			expect((await store.get(key))?.toString()).toBe(key);
			expect(await store.head(key)).toEqual({
				key,
				size: Buffer.byteLength(key),
			});
		}
		expect((await store.list("odd/")).map((o) => o.key)).toEqual(
			[...keys].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))),
		);
		expect((await store.list("odd/a b+c&")).map((o) => o.key)).toEqual([
			keys[0],
		]);
		for (const key of keys) await store.delete(key);
		expect(s3.objects.size).toBe(0);
		expect(s3.requests.every((r) => r.status !== 403)).toBe(true);
	});

	it("streams uploads with a Content-Length and an unsigned payload, and signs small bodies' hashes", async () => {
		const store = s3Store(s3);
		const dir = await temp("upload");
		const body = randomBytes(3 * 2 ** 20 + 5);
		await writeFile(join(dir, "pack.zip"), body);
		await store.upload("packs/2.9.3/p.zip", join(dir, "pack.zip"));
		expect(s3.objects.get("packs/2.9.3/p.zip")).toEqual(body);
		const [upload] = objectRequests("PUT", "packs/2.9.3/p.zip");
		expect(upload?.headers["content-length"]).toBe(String(body.length));
		expect(upload?.headers["transfer-encoding"]).toBeUndefined();
		expect(upload?.headers["x-amz-content-sha256"]).toBe("UNSIGNED-PAYLOAD");

		await store.put("pointers/2.9.3.json", "{}\n");
		const [put] = objectRequests("PUT", "pointers/2.9.3.json");
		expect(put?.headers["x-amz-content-sha256"]).toBe(
			createHash("sha256").update("{}\n").digest("hex"),
		);
	});

	it("follows continuation tokens through every page", async () => {
		const store = s3Store(s3);
		const keys = Array.from({ length: 7 }, (_, i) => `raw/2.9.3/game/k/f${i}`);
		for (const key of [...keys].reverse()) await store.put(key, key);
		await store.put("raw/2.9.3/other", "x");
		const listed = await store.list("raw/2.9.3/game/");
		expect(listed.map((o) => o.key)).toEqual(keys);
		const pages = s3.requests.filter((r) => r.key === null);
		expect(pages).toHaveLength(Math.ceil(keys.length / PAGE_SIZE));
		expect(pages[0]?.query).toEqual({
			"list-type": "2",
			prefix: "raw/2.9.3/game/",
		});
		// The tokens hold `+/=&<`, which must come back byte for byte.
		for (const page of pages.slice(1))
			expect(page.query["continuation-token"]).toMatch(/^t\+\/=&</);
	});

	it("fails, rather than return part of a listing, when a truncated page has no continuation token", async () => {
		const store = s3Store(s3);
		for (const key of ["a/1", "a/2", "a/3"]) await store.put(key, "");
		s3.continuationTokens = false;
		await expect(store.list("a/")).rejects.toThrow(
			"LIST r2://gtnh-almanac/a/: the server cut the listing short and gave no continuation token",
		);
		expect(s3.requests.filter((r) => r.key === null)).toHaveLength(1);
	});

	it("retries 503s and dropped connections, then succeeds", async () => {
		const store = s3Store(s3);
		const dir = await temp("retry");
		await writeFile(join(dir, "f"), "streamed");

		s3.fail("PUT", "a", 1);
		await store.put("a", "body");
		s3.fail("PUT", "b", 1, "reset");
		await store.upload("b", join(dir, "f"));
		s3.fail("GET", "a", 2);
		expect((await store.get("a"))?.toString()).toBe("body");
		s3.fail("GET", "b", 1, "reset");
		expect(await store.download("b", join(dir, "copy"))).toBe(true);
		expect(await readFile(join(dir, "copy"), "utf8")).toBe("streamed");
		s3.fail("HEAD", "a", 1);
		expect((await store.head("a"))?.size).toBe(4);
		s3.fail("GET", "", 1);
		expect(await store.list("")).toHaveLength(2);
		s3.fail("DELETE", "a", 1);
		await store.delete("a");

		expect(objectRequests("PUT", "a").map((r) => r.status)).toEqual([503, 200]);
		expect(objectRequests("PUT", "b").map((r) => r.status)).toEqual([-1, 200]);
		expect(s3.objects.get("b")?.toString()).toBe("streamed");
		expect(objectRequests("GET", "a").map((r) => r.status)).toEqual([
			503, 503, 200,
		]);
		expect(objectRequests("DELETE", "a").map((r) => r.status)).toEqual([
			503, 204,
		]);
	});

	it("gives up after three tries", async () => {
		const store = s3Store(s3);
		s3.fail("GET", "a", 5);
		await expect(store.get("a")).rejects.toThrow(
			"GET r2://gtnh-almanac/a: HTTP 503 ServiceUnavailable",
		);
		expect(objectRequests("GET", "a")).toHaveLength(3);
	});

	it("names the request and the cause when the network is down", async () => {
		// A port that was free a moment ago: connections are refused.
		const probe = createServer();
		await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
		const { port } = probe.address() as { port: number };
		await new Promise((done) => probe.close(done));
		const store = s3Store(s3, { endpoint: `http://127.0.0.1:${port}` });
		await expect(store.head("a")).rejects.toThrow(
			/^HEAD r2:\/\/gtnh-almanac\/a: fetch failed \(ECONNREFUSED\), after 3 tries$/,
		);
	});

	it("reports a missing bucket instead of an empty store", async () => {
		const store = s3Store(s3, { bucket: "another-bucket" });
		await expect(store.get("a")).rejects.toThrow(/HTTP 404 NoSuchBucket/);
		await expect(
			store.download("a", join(await temp("nb"), "a")),
		).rejects.toThrow(/NoSuchBucket/);
		await expect(store.list("")).rejects.toThrow(/HTTP 404 NoSuchBucket/);
	});

	it("refuses a file over the 5 GiB single-PUT limit before sending anything", async () => {
		const path = join(await temp("big"), "huge.zip");
		await writeFile(path, "");
		await truncate(path, 5 * 2 ** 30 + 1);
		await expect(s3Store(s3).upload("packs/huge.zip", path)).rejects.toThrow(
			/over the 5 GiB a single PUT takes/,
		);
		expect(s3.requests).toHaveLength(0);
	});
});
