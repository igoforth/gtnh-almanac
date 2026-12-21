export interface ObjectInfo {
	key: string;
	size: number;
}

/**
 * A flat object store keyed by `/`-separated strings (DESIGN §9.2). Every backend gives the same answers for
 * the same contents: writes are all-or-nothing, a missing object is `null`/`false` rather than an error, and
 * `list` returns every object under a string prefix in S3's key order.
 */
export interface Store {
	/** `file:///abs/dir` or `r2://<bucket>`; `openStore(store.url)` opens the same store. */
	readonly url: string;
	/** The object's bytes; `null` when it does not exist. */
	get(key: string): Promise<Buffer | null>;
	put(key: string, body: Buffer | string): Promise<void>;
	/** Streams a local file up, without reading it into memory (packs are ~750 MB). */
	upload(key: string, path: string): Promise<void>;
	/** Streams the object to `<path>.part`, then renames it to `path`; `false` when it does not exist. */
	download(key: string, path: string): Promise<boolean>;
	head(key: string): Promise<ObjectInfo | null>;
	/** Every object whose key starts with `prefix`, across all pages, sorted by key. */
	list(prefix: string): Promise<ObjectInfo[]>;
	/** Deleting a missing object is not an error. */
	delete(key: string): Promise<void>;
	/**
	 * Checks the store is there before work starts: an S3 bucket must exist (HeadBucket), and a `file:`
	 * directory is created when missing.
	 */
	verify(): Promise<void>;
}
