import { parseVersion } from "@gtnh-almanac/schema";
import { z } from "zod";
import { LTS_JDKS } from "./jdk.ts";

export const STATUSES = ["active", "pending", "on-demand", "excluded"] as const;
export type Status = (typeof STATUSES)[number];

/** One entry of `https://www.gtnewhorizons.com/versions.json`; only the fields the catalog reads. */
export const UpstreamEntry = z.object({
	title: z.string(),
	releaseDate: z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/, "expected YYYY/MM/DD"),
	maxJavaVersion: z.int().min(17, "packs are taken only as Java 17+ zips"),
	server: z.object({ java17_2XUrl: z.url() }),
	mmc: z.object({ java17_2XUrl: z.url() }),
});
export type UpstreamEntry = z.infer<typeof UpstreamEntry>;

const versionLabel = z
	.string()
	.refine((label) => parseVersion(label) !== null, "not a version label");

/** A reviewed correction for one release, keyed by release id in `overrides.json`. */
export const ReleaseOverride = z
	.strictObject({
		/** Replaces the server zip URL from versions.json. */
		server: z.url().optional(),
		/** Replaces the client (Prism/MultiMC) zip URL from versions.json. */
		client: z.url().optional(),
		/** Why the URLs are corrected, with the date it was checked. */
		note: z.string().min(1).optional(),
		/** Forces a status the rules would not assign. `active` comes only from the rules. */
		status: z.enum(["pending", "on-demand", "excluded"]).optional(),
		reason: z.string().min(1).optional(),
		/** Extra languages resolved statically for this release (DESIGN §12.5). */
		languages: z.array(z.string().regex(/^[a-z]{2}_[A-Z]{2}$/)).optional(),
	})
	.refine(
		(o) => (o.status === undefined) === (o.reason === undefined),
		"status and reason go together",
	)
	.refine(
		(o) =>
			(o.server === undefined && o.client === undefined) ||
			o.note !== undefined,
		"a URL correction needs a note",
	);
export type ReleaseOverride = z.infer<typeof ReleaseOverride>;

export const DisabledMod = z.strictObject({
	/** The mod's name in the DreamAssemblerXXL manifest. */
	mod: z.string().min(1),
	reason: z.string().min(1),
});
export type DisabledMod = z.infer<typeof DisabledMod>;

export const Overrides = z.strictObject({
	/** The oldest stable that is `active`; older stables are `pending` (DESIGN §15.2). */
	enabledFrom: versionLabel,
	releases: z.record(z.string(), ReleaseOverride),
	/** Mods moved out of `mods/` before launch, on both sides unless the manifest says `CLIENT` (DESIGN §11.4). */
	disableMods: z.array(DisabledMod),
});
export type Overrides = z.infer<typeof Overrides>;

export const Pack = z.strictObject({
	url: z.url(),
	/** Filled by `almanac mirror`; upstream publishes no sizes or hashes. */
	size: z.int().positive().nullable(),
	sha256: z
		.string()
		.regex(/^[0-9a-f]{64}$/)
		.nullable(),
});
export type Pack = z.infer<typeof Pack>;

/** One entry of `catalog/releases.json` (DESIGN §15.1). */
export const Release = z.strictObject({
	id: z.string().min(1),
	/** Upstream's own spelling: the versions.json key. */
	label: z.string().min(1),
	/** `null` when the label is not a version. */
	channel: z.enum(["stable", "beta"]).nullable(),
	line: z.string().nullable(),
	date: z.iso.date(),
	maxJava: z.int(),
	jdk: z.literal(LTS_JDKS),
	status: z.enum(STATUSES),
	/** Set for every status other than `active`. */
	reason: z.string().nullable(),
	server: Pack,
	client: Pack,
	/** `DreamAssemblerXXL@<commit>:releases/manifests/<version>.json`. */
	manifest: z.string().nullable(),
	/** `GTNH-Translations@<commit>`, the overlay the static stage reads. */
	translations: z.string().nullable(),
	languages: z.array(z.string()),
});
export type Release = z.infer<typeof Release>;

export const Catalog = z.array(Release);
