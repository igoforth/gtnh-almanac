import { createHash } from "node:crypto";
import { createWriteStream, openAsBlob } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { AwsV4Signer } from "aws4fetch";
import { assertKey, assertPrefix, compareKeys, PART } from "./keys.ts";
import type { ObjectInfo, Store } from "./store.ts";

/**
 * An S3-compatible bucket, path-style (`<endpoint>/<bucket>/<key>`), signed with SigV4 for service `s3` in
 * region `auto`: Cloudflare R2 requires that region, and cloudflare-fs takes the region from the signature.
 */
export interface S3Options {
	/** The store URL's scheme: the store calls itself `<scheme>://<bucket>`. */
	scheme: string;
	bucket: string;
	/** The API origin, e.g. `https://<account id>.r2.cloudflarestorage.com` or a cloudflare-fs gateway. */
	endpoint: string;
	accessKeyId: string;
	secretAccessKey: string;
	/** Tries per request, the first included (default 3). */
	attempts?: number;
	/** Wait before the second try, doubled before each later one (default 1000 ms). */
	retryDelayMs?: number;
	/**
	 * A file larger than this goes up as a multipart upload in parts of this size (default 64 MiB): it keeps
	 * every request under Cloudflare's request-body cap. R2 wants every part but the last the same size, and
	 * S3 at least 5 MiB.
	 */
	partSize?: number;
}

/** S3's rule for bucket names, without dots: 3-63 lowercase letters, digits and hyphens. */
export const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

const MiB = 2 ** 20;
const DEFAULT_PART_SIZE = 64 * MiB;
/** S3's bounds: parts of 5 MiB to 5 GiB (the last may be smaller), at most 10,000 of them. */
const MIN_PART_SIZE = 5 * MiB;
const MAX_PART_SIZE = 5 * 1024 * MiB;
const MAX_PARTS = 10_000;
const EMPTY_SHA256 =
	"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/** RFC 3986 encoding, as SigV4 canonicalizes: everything but `A-Za-z0-9-._~`. */
const encode = (s: string) =>
	encodeURIComponent(s).replace(
		/[!'()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
	);

const XML_ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
};

function decodeXml(text: string): string {
	return text.replace(
		/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|(amp|lt|gt|quot|apos));/g,
		(_, hex: string | undefined, dec: string | undefined, name: string) =>
			hex !== undefined
				? String.fromCodePoint(Number.parseInt(hex, 16))
				: dec !== undefined
					? String.fromCodePoint(Number(dec))
					: (XML_ENTITIES[name] ?? ""),
	);
}

const XML_ESCAPES: Record<string, string> = Object.fromEntries(
	Object.entries(XML_ENTITIES).map(([name, c]) => [c, `&${name};`]),
);
const escapeXml = (text: string) =>
	text.replace(/[&<>"']/g, (c) => XML_ESCAPES[c] ?? c);

const element = (xml: string, name: string) => {
	const match = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
	return match?.[1] === undefined ? null : decodeXml(match[1]);
};

interface ListPage {
	objects: ObjectInfo[];
	next: string | null;
}

/** One ListObjectsV2 response. Keys arrive XML-escaped; `encoding-type` is not requested. */
function parseListPage(what: string, xml: string): ListPage {
	const objects: ObjectInfo[] = [];
	for (const [, contents = ""] of xml.matchAll(
		/<Contents>([\s\S]*?)<\/Contents>/g,
	)) {
		const key = element(contents, "Key");
		const sizeText = element(contents, "Size");
		const size = Number(sizeText);
		if (key === null || !sizeText || !Number.isSafeInteger(size))
			throw new Error(`${what}: unreadable <Contents> ${contents}`);
		objects.push({ key, size });
	}
	const truncated = element(xml, "IsTruncated") === "true";
	const next = truncated ? element(xml, "NextContinuationToken") : null;
	if (truncated && !next)
		throw new Error(
			`${what}: the server cut the listing short and gave no continuation token, so the rest cannot be read`,
		);
	return { objects, next };
}

class HttpError extends Error {
	override name = "S3Error";
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

/** A successful answer the client cannot use, such as a part without an ETag; trying again would not help. */
class AnswerError extends Error {
	override name = "S3Error";
}

/** 5xx and 429 are worth another try; other HTTP answers are final. Network errors are retried. */
const retryable = (error: unknown) =>
	error instanceof HttpError
		? error.status >= 500 || error.status === 429
		: !(error instanceof AnswerError);

const describe = (error: unknown) => {
	const e = error as Error & { cause?: { message?: string; code?: string } };
	const cause = e.cause?.code ?? e.cause?.message;
	return cause ? `${e.message} (${cause})` : String(e.message ?? error);
};

/** Reads the body to the end so the connection can be reused. */
const drain = async (response: Response) => {
	await response.arrayBuffer();
};

/**
 * The `r2:` and `cffs:` backends: an S3-compatible API, signed by aws4fetch. Requests go through the global
 * `fetch`, so `NODE_USE_ENV_PROXY=1` routes them through a proxy.
 */
export class S3Store implements Store {
	readonly url: string;
	private readonly bucket: string;
	private readonly endpoint: string;
	/** `<endpoint>/<bucket>`. */
	private readonly base: string;
	private readonly credentials: {
		accessKeyId: string;
		secretAccessKey: string;
	};
	private readonly attempts: number;
	private readonly retryDelayMs: number;
	private readonly partSize: number;
	/** aws4fetch's per-day signing-key cache. */
	private readonly signingKeys = new Map<string, ArrayBuffer>();

	constructor(options: S3Options) {
		if (!BUCKET_NAME.test(options.bucket))
			throw new Error(`invalid bucket name ${JSON.stringify(options.bucket)}`);
		this.url = `${options.scheme}://${options.bucket}`;
		this.bucket = options.bucket;
		this.endpoint = options.endpoint.replace(/\/+$/, "");
		this.base = `${this.endpoint}/${options.bucket}`;
		this.credentials = {
			accessKeyId: options.accessKeyId,
			secretAccessKey: options.secretAccessKey,
		};
		this.attempts = options.attempts ?? 3;
		this.retryDelayMs = options.retryDelayMs ?? 1000;
		this.partSize = options.partSize ?? DEFAULT_PART_SIZE;
		if (
			!Number.isSafeInteger(this.partSize) ||
			this.partSize < MIN_PART_SIZE ||
			this.partSize > MAX_PART_SIZE
		)
			throw new Error(
				`partSize ${this.partSize} is outside S3's part sizes, 5 MiB to 5 GiB`,
			);
	}

	private objectUrl(key: string): string {
		return `${this.base}/${assertKey(key).split("/").map(encode).join("/")}`;
	}

	private async send(
		method: "GET" | "HEAD" | "PUT" | "POST" | "DELETE",
		url: string,
		payloadSha256: string,
		body?: Buffer | Blob,
	): Promise<Response> {
		const signer = new AwsV4Signer({
			method,
			url,
			headers: { "x-amz-content-sha256": payloadSha256 },
			...this.credentials,
			service: "s3",
			region: "auto",
			cache: this.signingKeys,
		});
		const signed = await signer.sign();
		// The exact stored bytes, never a recompressed transfer (an edge may compress for clients that accept it).
		signed.headers.set("accept-encoding", "identity");
		return fetch(signed.url, {
			method,
			headers: signed.headers,
			body: body ?? null,
		});
	}

	private async error(what: string, response: Response): Promise<HttpError> {
		const text = await response.text().catch(() => "");
		const code = element(text, "Code");
		const message = element(text, "Message");
		return new HttpError(
			response.status,
			`${what}: HTTP ${response.status}${code ? ` ${code}` : ""}${message ? `: ${message}` : ""}`,
		);
	}

	/** Runs one request, response handling included, retrying with backoff; `what` names it in errors. */
	private async retry<T>(what: string, attempt: () => Promise<T>): Promise<T> {
		for (let n = 1; ; n++) {
			try {
				return await attempt();
			} catch (error) {
				if (!retryable(error)) throw error;
				if (n >= this.attempts)
					throw error instanceof HttpError
						? error
						: new Error(`${what}: ${describe(error)}, after ${n} tries`, {
								cause: error,
							});
				await sleep(this.retryDelayMs * 2 ** (n - 1));
			}
		}
	}

	/**
	 * Whether the answer says the object does not exist. A missing bucket is an error instead: treating it as
	 * "no object" would make the whole store look empty.
	 */
	private async missing(what: string, response: Response): Promise<boolean> {
		if (response.status !== 404) return false;
		const text = await response.text().catch(() => "");
		if (element(text, "Code") === "NoSuchBucket")
			throw new HttpError(404, `${what}: HTTP 404 NoSuchBucket`);
		return true;
	}

	async get(key: string): Promise<Buffer | null> {
		const url = this.objectUrl(key);
		const what = `GET ${this.url}/${key}`;
		return this.retry(what, async () => {
			const response = await this.send("GET", url, EMPTY_SHA256);
			if (await this.missing(what, response)) return null;
			if (!response.ok) throw await this.error(what, response);
			return Buffer.from(await response.arrayBuffer());
		});
	}

	async put(key: string, body: Buffer | string): Promise<void> {
		const url = this.objectUrl(key);
		const what = `PUT ${this.url}/${key}`;
		const bytes = typeof body === "string" ? Buffer.from(body) : body;
		// Small bodies are signed with their hash, so a server that checks it refuses a body changed in transit.
		const sha256 = createHash("sha256").update(bytes).digest("hex");
		return this.retry(what, async () => {
			const response = await this.send("PUT", url, sha256, bytes);
			if (!response.ok) throw await this.error(what, response);
			await drain(response);
		});
	}

	/** HeadBucket: the bucket must exist, or every key would look missing and the store empty. */
	async verify(): Promise<void> {
		const what = `HEAD ${this.url}`;
		await this.retry(what, async () => {
			const response = await this.send("HEAD", this.base, EMPTY_SHA256);
			if (response.status === 404)
				throw new HttpError(
					404,
					`the store bucket ${this.bucket} does not exist at ${this.endpoint}`,
				);
			if (!response.ok) throw await this.error(what, response);
		});
	}

	async upload(key: string, path: string): Promise<void> {
		const url = this.objectUrl(key);
		const what = `PUT ${this.url}/${key}`;
		const { size } = await stat(path);
		if (size > this.partSize) return this.uploadParts(what, url, path, size);
		await this.retry(what, async () => {
			// A file-backed Blob streams from disk and gives fetch its Content-Length; each try reopens it.
			const body = await openAsBlob(path);
			const response = await this.send("PUT", url, "UNSIGNED-PAYLOAD", body);
			if (!response.ok) throw await this.error(what, response);
			await drain(response);
		});
	}

	/**
	 * A multipart upload: create it, send each part as a ranged read of the file (retried on its own), then
	 * complete it. Any failure aborts the upload, so no parts stay behind.
	 */
	private async uploadParts(
		what: string,
		url: string,
		path: string,
		size: number,
	): Promise<void> {
		const count = Math.ceil(size / this.partSize);
		if (count > MAX_PARTS)
			throw new Error(
				`${what}: ${path} is ${size} B, more than ${MAX_PARTS} parts of ${this.partSize} B`,
			);
		const uploadId = await this.retry(`${what} (create)`, async () => {
			const response = await this.send("POST", `${url}?uploads`, EMPTY_SHA256);
			if (!response.ok) throw await this.error(`${what} (create)`, response);
			const id = element(await response.text(), "UploadId");
			if (!id)
				throw new AnswerError(`${what} (create): no UploadId in the answer`);
			return id;
		});
		const upload = `${url}?uploadId=${encode(uploadId)}`;
		try {
			const etags: string[] = [];
			for (let n = 1; n <= count; n++) {
				const part = `${what} (part ${n} of ${count})`;
				const start = (n - 1) * this.partSize;
				const end = Math.min(start + this.partSize, size);
				etags.push(
					await this.retry(part, async () => {
						const body = (await openAsBlob(path)).slice(start, end);
						const response = await this.send(
							"PUT",
							`${url}?partNumber=${n}&uploadId=${encode(uploadId)}`,
							"UNSIGNED-PAYLOAD",
							body,
						);
						if (!response.ok) throw await this.error(part, response);
						await drain(response);
						const etag = response.headers.get("etag");
						if (!etag) throw new AnswerError(`${part}: no ETag in the answer`);
						return etag;
					}),
				);
			}
			const complete = Buffer.from(
				`<CompleteMultipartUpload>${etags.map((etag, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${escapeXml(etag)}</ETag></Part>`).join("")}</CompleteMultipartUpload>`,
			);
			const sha256 = createHash("sha256").update(complete).digest("hex");
			await this.retry(`${what} (complete)`, async () => {
				const response = await this.send("POST", upload, sha256, complete);
				if (!response.ok)
					throw await this.error(`${what} (complete)`, response);
				// S3 may answer 200 and fail in the body; such a failure is worth another try.
				const text = await response.text();
				if (text.includes("<Error>"))
					throw new Error(
						`${element(text, "Code") ?? "Error"}: ${element(text, "Message") ?? ""}`,
					);
			});
		} catch (error) {
			const aborted = await this.retry(`${what} (abort)`, async () => {
				const response = await this.send("DELETE", upload, EMPTY_SHA256);
				if (!response.ok && response.status !== 404)
					throw await this.error(`${what} (abort)`, response);
				await drain(response);
			}).then(
				() => null,
				(abort: unknown) => abort,
			);
			if (aborted === null) throw error;
			throw new Error(
				`${(error as Error).message}; aborting upload ${uploadId} failed too: ${(aborted as Error).message}`,
				{ cause: error },
			);
		}
	}

	async download(key: string, path: string): Promise<boolean> {
		const url = this.objectUrl(key);
		const what = `GET ${this.url}/${key}`;
		const part = `${path}${PART}`;
		return this.retry(what, async () => {
			const response = await this.send("GET", url, EMPTY_SHA256);
			if (await this.missing(what, response)) return false;
			if (!response.ok || response.body === null)
				throw await this.error(what, response);
			await mkdir(dirname(resolve(path)), { recursive: true });
			try {
				await pipeline(
					Readable.fromWeb(response.body),
					createWriteStream(part),
				);
				const expected = response.headers.get("content-length");
				const { size } = await stat(part);
				if (expected !== null && Number(expected) !== size)
					throw new Error(`short read: ${size} of ${expected} B`);
				await rename(part, path);
			} catch (error) {
				await rm(part, { force: true });
				throw error;
			}
			return true;
		});
	}

	async head(key: string): Promise<ObjectInfo | null> {
		const url = this.objectUrl(key);
		const what = `HEAD ${this.url}/${key}`;
		return this.retry(what, async () => {
			const response = await this.send("HEAD", url, EMPTY_SHA256);
			if (response.status === 404) return null;
			if (!response.ok) throw await this.error(what, response);
			const length = response.headers.get("content-length");
			const size = Number(length);
			if (length === null || length === "" || !Number.isSafeInteger(size))
				throw new Error(`${what}: no Content-Length in the answer`);
			return { key, size };
		});
	}

	async list(prefix: string): Promise<ObjectInfo[]> {
		assertPrefix(prefix);
		const what = `LIST ${this.url}/${prefix}`;
		const objects: ObjectInfo[] = [];
		const seen = new Set<string>();
		let token: string | null = null;
		do {
			const params: [string, string][] = [
				["list-type", "2"],
				["prefix", prefix],
			];
			if (token !== null) params.push(["continuation-token", token]);
			const url = `${this.base}?${params.map(([k, v]) => `${encode(k)}=${encode(v)}`).join("&")}`;
			const xml = await this.retry(what, async () => {
				const response = await this.send("GET", url, EMPTY_SHA256);
				if (!response.ok) throw await this.error(what, response);
				return response.text();
			});
			const page = parseListPage(what, xml);
			objects.push(...page.objects);
			token = page.next;
			if (token !== null) {
				if (seen.has(token))
					throw new Error(`${what}: continuation token repeated`);
				seen.add(token);
			}
		} while (token !== null);
		return objects.sort((a, b) => compareKeys(a.key, b.key));
	}

	async delete(key: string): Promise<void> {
		const url = this.objectUrl(key);
		const what = `DELETE ${this.url}/${key}`;
		return this.retry(what, async () => {
			const response = await this.send("DELETE", url, EMPTY_SHA256);
			if (!response.ok && response.status !== 404)
				throw await this.error(what, response);
			await drain(response);
		});
	}
}
