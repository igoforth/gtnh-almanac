import { createHash, createHmac } from "node:crypto";
import {
	createServer,
	type IncomingHttpHeaders,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

export const ACCESS_KEY_ID = "AKIDEXAMPLE";
export const SECRET_ACCESS_KEY = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";
export const BUCKET = "gtnh-almanac";
/** Small, so a handful of objects already spans several ListObjectsV2 pages. */
export const PAGE_SIZE = 2;

export interface SeenRequest {
	method: string;
	/** The decoded object key; `null` for bucket-level requests (ListObjectsV2). */
	key: string | null;
	query: Record<string, string>;
	headers: IncomingHttpHeaders;
	status: number;
}

type Fault = "503" | "reset";

export interface FakeS3 {
	endpoint: string;
	objects: Map<string, Buffer>;
	requests: SeenRequest[];
	/** `false` answers a truncated listing without `NextContinuationToken`, as cloudflare-fs does past its cap. */
	continuationTokens: boolean;
	/** The next `times` requests for `<METHOD> <key>` (key `""` for a listing) fail with `fault`. */
	fail(method: string, key: string, times: number, fault?: Fault): void;
	close(): Promise<void>;
}

const sha256 = (data: string | Buffer) =>
	createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) =>
	createHmac("sha256", key).update(data).digest();
const rfc3986 = (s: string) =>
	encodeURIComponent(s).replace(
		/[!'()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
	);
const escapeXml = (s: string) =>
	s.replace(
		/[&<>"']/g,
		(c) =>
			({
				"&": "&amp;",
				"<": "&lt;",
				">": "&gt;",
				'"': "&quot;",
				"'": "&apos;",
			})[c] ?? c,
	);
const byteOrder = (a: string, b: string) =>
	Buffer.compare(Buffer.from(a), Buffer.from(b));

const AUTHORIZATION =
	/^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/([^/]+)\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$/;

/**
 * Recomputes the SigV4 signature the way S3 does, independently of aws4fetch: decode the request path and
 * query as received, re-encode them per RFC 3986, and sign with the shared secret. Returns an S3 error code
 * when the request is not correctly signed.
 */
function verify(
	req: IncomingMessage,
	rawPath: string,
	rawQuery: string,
	body: Buffer,
): string | null {
	const match = AUTHORIZATION.exec(req.headers.authorization ?? "");
	if (match === null) return "AuthorizationHeaderMalformed";
	const [, accessKey, date, region, service, signedHeaders, signature] =
		match as unknown as string[];
	if (accessKey !== ACCESS_KEY_ID) return "InvalidAccessKeyId";
	if (region !== "auto" || service !== "s3")
		return "AuthorizationHeaderMalformed";
	const amzDate = String(req.headers["x-amz-date"] ?? "");
	if (!/^\d{8}T\d{6}Z$/.test(amzDate) || !amzDate.startsWith(date ?? ""))
		return "AccessDenied";
	const payload = String(req.headers["x-amz-content-sha256"] ?? "");
	if (payload !== "UNSIGNED-PAYLOAD" && payload !== sha256(body))
		return "XAmzContentSHA256Mismatch";
	const signed = (signedHeaders ?? "").split(";");
	for (const required of ["host", "x-amz-date", "x-amz-content-sha256"])
		if (!signed.includes(required)) return "AccessDenied";

	const canonicalUri = rawPath
		.split("/")
		.map((segment) => rfc3986(decodeURIComponent(segment)))
		.join("/");
	const canonicalQuery =
		rawQuery === ""
			? ""
			: rawQuery
					.split("&")
					.map((pair) => {
						const [k = "", v = ""] = pair.split("=");
						return [
							rfc3986(decodeURIComponent(k)),
							rfc3986(decodeURIComponent(v)),
						] as const;
					})
					.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
					.map(([k, v]) => `${k}=${v}`)
					.join("&");
	const canonicalHeaders = signed
		.map(
			(h) =>
				`${h}:${String(req.headers[h] ?? "")
					.trim()
					.replace(/\s+/g, " ")}\n`,
		)
		.join("");
	const canonicalRequest = [
		req.method,
		canonicalUri,
		canonicalQuery,
		canonicalHeaders,
		signedHeaders,
		payload,
	].join("\n");
	const scope = `${date}/auto/s3/aws4_request`;
	const stringToSign = [
		"AWS4-HMAC-SHA256",
		amzDate,
		scope,
		sha256(canonicalRequest),
	].join("\n");
	let key = hmac(`AWS4${SECRET_ACCESS_KEY}`, date ?? "");
	for (const part of ["auto", "s3", "aws4_request"]) key = hmac(key, part);
	const expected = createHmac("sha256", key).update(stringToSign).digest("hex");
	return expected === signature ? null : "SignatureDoesNotMatch";
}

const errorXml = (code: string) =>
	`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code} (fake)</Message></Error>`;

/** An in-process S3 endpoint with R2's path-style addressing, enough of the API for the store. */
export async function startFakeS3(): Promise<FakeS3> {
	const objects = new Map<string, Buffer>();
	const requests: SeenRequest[] = [];
	const faults = new Map<string, Fault[]>();
	const tokens = new Map<string, number>();
	const fake: FakeS3 = {
		endpoint: "",
		objects,
		requests,
		continuationTokens: true,
		fail(method, key, times, fault = "503") {
			const list = faults.get(`${method} ${key}`) ?? [];
			list.push(...Array<Fault>(times).fill(fault));
			faults.set(`${method} ${key}`, list);
		},
		close: async () => {},
	};

	const handle = async (req: IncomingMessage, res: ServerResponse) => {
		const chunks: Buffer[] = [];
		for await (const chunk of req) chunks.push(chunk as Buffer);
		const body = Buffer.concat(chunks);
		const raw = req.url ?? "/";
		const q = raw.indexOf("?");
		const rawPath = q < 0 ? raw : raw.slice(0, q);
		const rawQuery = q < 0 ? "" : raw.slice(q + 1);
		const segments = rawPath.slice(1).split("/");
		const bucket = decodeURIComponent(segments[0] ?? "");
		const key =
			segments.length > 1
				? segments.slice(1).map(decodeURIComponent).join("/")
				: null;
		const query = Object.fromEntries(
			rawQuery === ""
				? []
				: rawQuery.split("&").map((pair) => {
						const [k = "", v = ""] = pair.split("=");
						return [decodeURIComponent(k), decodeURIComponent(v)];
					}),
		);
		const seen: SeenRequest = {
			method: req.method ?? "",
			key,
			query,
			headers: req.headers,
			status: 0,
		};
		requests.push(seen);
		const reply = (
			status: number,
			text = "",
			headers: Record<string, string | number> = {},
		) => {
			seen.status = status;
			res.writeHead(status, {
				"content-length": Buffer.byteLength(text),
				...headers,
			});
			res.end(req.method === "HEAD" ? undefined : text);
		};

		const fault = faults.get(`${req.method} ${key ?? ""}`)?.shift();
		if (fault === "reset") {
			seen.status = -1;
			req.socket.destroy();
			return;
		}
		if (fault === "503") return reply(503, errorXml("ServiceUnavailable"));

		const denied = verify(req, rawPath, rawQuery, body);
		if (denied !== null) return reply(403, errorXml(denied));
		if (bucket !== BUCKET) return reply(404, errorXml("NoSuchBucket"));

		if (key === null) {
			if (req.method !== "GET" || query["list-type"] !== "2")
				return reply(400, errorXml("InvalidRequest"));
			const prefix = query.prefix ?? "";
			const all = [...objects.keys()]
				.filter((k) => k.startsWith(prefix))
				.sort(byteOrder);
			const token = query["continuation-token"];
			const start = token === undefined ? 0 : tokens.get(token);
			if (start === undefined) return reply(400, errorXml("InvalidArgument"));
			const page = all.slice(start, start + PAGE_SIZE);
			const truncated = start + PAGE_SIZE < all.length;
			// Opaque, and full of characters that need escaping in both the query string and XML.
			const next = `t+/=&<${Buffer.from(all[start + PAGE_SIZE] ?? "").toString("base64")}`;
			if (truncated) tokens.set(next, start + PAGE_SIZE);
			const contents = page
				.map(
					(k) =>
						`<Contents><Key>${escapeXml(k)}</Key><LastModified>2026-12-20T00:00:00.000Z</LastModified><ETag>&quot;x&quot;</ETag><Size>${objects.get(k)?.length ?? 0}</Size><StorageClass>STANDARD</StorageClass></Contents>`,
				)
				.join("");
			return reply(
				200,
				`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${BUCKET}</Name><Prefix>${escapeXml(prefix)}</Prefix><KeyCount>${page.length}</KeyCount><MaxKeys>${PAGE_SIZE}</MaxKeys><IsTruncated>${truncated}</IsTruncated>${token === undefined ? "" : `<ContinuationToken>${escapeXml(token)}</ContinuationToken>`}${contents}${truncated && fake.continuationTokens ? `<NextContinuationToken>${escapeXml(next)}</NextContinuationToken>` : ""}</ListBucketResult>`,
				{ "content-type": "application/xml" },
			);
		}

		const object = objects.get(key);
		switch (req.method) {
			case "PUT":
				objects.set(key, body);
				return reply(200, "", { etag: '"x"' });
			case "GET":
			case "HEAD":
				if (object === undefined) return reply(404, errorXml("NoSuchKey"));
				seen.status = 200;
				res.writeHead(200, { "content-length": object.length });
				res.end(req.method === "HEAD" ? undefined : object);
				return;
			case "DELETE":
				objects.delete(key);
				return reply(204);
			default:
				return reply(405, errorXml("MethodNotAllowed"));
		}
	};

	const server = createServer((req, res) => {
		handle(req, res).catch((error: unknown) => {
			res.writeHead(500);
			res.end(String(error));
		});
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const { port } = server.address() as AddressInfo;
	fake.endpoint = `http://127.0.0.1:${port}`;
	fake.close = () =>
		new Promise<void>((done, failed) => {
			server.closeAllConnections();
			server.close((error) => (error ? failed(error) : done()));
		});
	return fake;
}
