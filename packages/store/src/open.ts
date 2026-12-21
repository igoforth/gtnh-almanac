import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FileStore } from "./file.ts";
import { BUCKET_NAME, type S3Options, S3Store } from "./s3.ts";
import type { Store } from "./store.ts";

export const DEFAULT_STORE = "file://.almanac/store";

type Env = Readonly<Record<string, string | undefined>>;
type S3Access = Pick<S3Options, "endpoint" | "accessKeyId" | "secretAccessKey">;

/** An http(s) origin from the environment, without a trailing slash. */
function origin(name: string, value: string): string {
	const url = URL.parse(value);
	if (url === null || !["http:", "https:"].includes(url.protocol))
		throw new Error(
			`${name} must be an http(s) URL, got ${JSON.stringify(value)}`,
		);
	return value.replace(/\/+$/, "");
}

/** Every variable in `names` is set and non-empty, or the error names each one that is not. */
function required(url: string, env: Env, names: readonly string[]): void {
	const missing = names.filter((name) => !env[name]);
	if (missing.length > 0)
		throw new Error(`${url} needs ${missing.join(", ")} in the environment`);
}

/**
 * The S3-compatible stores, by scheme. Each reads its endpoint and credentials from the environment, and
 * fails at open time, before any work, when one is missing.
 */
const S3_SCHEMES: Record<string, (url: string, env: Env) => S3Access> = {
	/**
	 * Cloudflare R2: `R2_ACCOUNT_ID` gives the account's endpoint; `R2_ENDPOINT` replaces it (another
	 * jurisdiction, a local S3).
	 */
	r2: (url, env) => {
		const keys = ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"];
		required(url, env, env.R2_ENDPOINT ? keys : ["R2_ACCOUNT_ID", ...keys]);
		const account = env.R2_ACCOUNT_ID ?? "";
		if (!env.R2_ENDPOINT && !/^[A-Za-z0-9-]+$/.test(account))
			throw new Error(
				`R2_ACCOUNT_ID ${JSON.stringify(account)} is not an account id`,
			);
		return {
			endpoint: env.R2_ENDPOINT
				? origin("R2_ENDPOINT", env.R2_ENDPOINT)
				: `https://${account}.r2.cloudflarestorage.com`,
			accessKeyId: env.R2_ACCESS_KEY_ID ?? "",
			secretAccessKey: env.R2_SECRET_ACCESS_KEY ?? "",
		};
	},
	/** cloudflare-fs: the S3 surface of its gateway worker, with the gateway's own S3 key pair. */
	cffs: (url, env) => {
		required(url, env, [
			"CFFS_GATEWAY_URL",
			"CFFS_S3_ACCESS_KEY_ID",
			"CFFS_S3_SECRET_ACCESS_KEY",
		]);
		return {
			endpoint: origin("CFFS_GATEWAY_URL", env.CFFS_GATEWAY_URL ?? ""),
			accessKeyId: env.CFFS_S3_ACCESS_KEY_ID ?? "",
			secretAccessKey: env.CFFS_S3_SECRET_ACCESS_KEY ?? "",
			// The gateway buffers a whole part, about twice over, inside a ~128 MB worker isolate (S3.md).
			partSize: 16 * 2 ** 20,
		};
	},
};

/**
 * Opens the store a URL names; without one, `ALMANAC_STORE`, else `file://.almanac/store`.
 * - `file:///abs/dir` is an absolute directory, `file://<dir>` one relative to the working directory.
 * - `r2://<bucket>` is Cloudflare R2, `cffs://<bucket>` a cloudflare-fs gateway; both take their endpoint and
 *   credentials from `env`.
 */
export function openStore(url?: string, env: Env = process.env): Store {
	const target = url || env.ALMANAC_STORE || DEFAULT_STORE;
	const scheme = /^([a-z0-9]+):\/\//.exec(target)?.[1];
	if (scheme === "file") {
		const path = target.slice("file://".length);
		if (path === "")
			throw new Error(
				`invalid store URL ${JSON.stringify(target)}: no directory`,
			);
		return new FileStore(
			path.startsWith("/") ? fileURLToPath(target) : resolve(path),
		);
	}
	const s3 =
		scheme !== undefined && Object.hasOwn(S3_SCHEMES, scheme)
			? S3_SCHEMES[scheme]
			: undefined;
	if (scheme === undefined || s3 === undefined)
		throw new Error(
			`unsupported store URL ${JSON.stringify(target)}: use file://<dir>, r2://<bucket> or cffs://<bucket>`,
		);
	const bucket = target.slice(`${scheme}://`.length).replace(/\/$/, "");
	if (!BUCKET_NAME.test(bucket))
		throw new Error(
			`invalid store URL ${JSON.stringify(target)}: expected ${scheme}://<bucket>, a bucket name of 3-63 lowercase letters, digits and hyphens`,
		);
	return new S3Store({ scheme, bucket, ...s3(target, env) });
}
