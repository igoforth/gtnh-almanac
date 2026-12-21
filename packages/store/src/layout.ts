/** Object keys of the store (DESIGN §9.2). `raw` gives a prefix (trailing `/`); the rest give object keys. */
export const layout = {
	pack: (release: string, sha256: string) => `packs/${release}/${sha256}.zip`,
	raw: (release: string, stage: "game" | "static", key: string) =>
		`raw/${release}/${stage}/${key}/`,
	db: (release: string, buildKey: string, file: string) =>
		`db/${release}/${buildKey}/${file}`,
	changes: (release: string, buildKey: string, previousBuildKey: string) =>
		`changes/${release}/${buildKey}--${previousBuildKey}.sqlite.zst`,
	rejected: (release: string, buildKey: string, file: string) =>
		`rejected/${release}/${buildKey}/${file}`,
	logs: (release: string, gameKey: string, attempt: number, file: string) =>
		`logs/${release}/${gameKey}/${attempt}/${file}`,
	pointer: (release: string) => `pointers/${release}.json`,
	index: "index.json",
} as const;
