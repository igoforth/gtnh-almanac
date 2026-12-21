import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	FileStore,
	openStore,
	type S3Options,
	S3Store,
	type Store,
} from "../src/index.ts";
import {
	ACCESS_KEY_ID,
	BUCKET,
	type FakeS3,
	SECRET_ACCESS_KEY,
	startFakeS3,
} from "./fake-s3.ts";

export const temp = (prefix: string) =>
	mkdtemp(join(tmpdir(), `almanac-store-${prefix}-`));

export interface Backend {
	store: Store;
	close(): Promise<void>;
}

/** An `r2:` client for the fake, with retries that do not wait. */
export const s3Store = (s3: FakeS3, options: Partial<S3Options> = {}) =>
	new S3Store({
		scheme: "r2",
		bucket: BUCKET,
		accessKeyId: ACCESS_KEY_ID,
		secretAccessKey: SECRET_ACCESS_KEY,
		endpoint: s3.endpoint,
		retryDelayMs: 1,
		...options,
	});

/** What `openStore` reads for each S3 scheme, pointed at the fake. */
export const fakeEnv = (s3: FakeS3) => ({
	r2: {
		R2_ENDPOINT: `${s3.endpoint}/`,
		R2_ACCESS_KEY_ID: ACCESS_KEY_ID,
		R2_SECRET_ACCESS_KEY: SECRET_ACCESS_KEY,
	},
	cffs: {
		CFFS_GATEWAY_URL: s3.endpoint,
		CFFS_S3_ACCESS_KEY_ID: ACCESS_KEY_ID,
		CFFS_S3_SECRET_ACCESS_KEY: SECRET_ACCESS_KEY,
	},
});

/** The backends every store must behave the same on; the S3 schemes run against the fake. */
export const BACKENDS: Record<"file" | "r2" | "cffs", () => Promise<Backend>> =
	{
		file: async () => ({
			store: new FileStore(await temp("file")),
			close: async () => {},
		}),
		r2: async () => {
			const s3 = await startFakeS3();
			return { store: s3Store(s3), close: () => s3.close() };
		},
		cffs: async () => {
			const s3 = await startFakeS3();
			return {
				store: openStore(`cffs://${BUCKET}`, fakeEnv(s3).cffs),
				close: () => s3.close(),
			};
		},
	};
