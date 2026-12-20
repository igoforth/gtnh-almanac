export type Stage = "beta" | "rc";
export type Channel = "stable" | "beta";

export interface Version {
	major: number;
	minor: number;
	patch: number;
	/** `null` for a stable release. */
	stage: Stage | null;
	/** The pre-release number; `null` for a stable release. */
	n: number | null;
}

// Upstream spells pre-releases `2.5.0-RC1`, `2.8.0-rc-1`, `2.9.0-RC-1` and `2.9.0-beta-3`.
const VERSION_LABEL = /^(\d+)\.(\d+)\.(\d+)(?:-(beta|rc)-?(\d+))?$/i;

/** Parses an upstream version label; `null` when the label is not a version (e.g. "April fools 2025"). */
export function parseVersion(label: string): Version | null {
	const match = VERSION_LABEL.exec(label.trim());
	if (match === null) return null;
	const stage = match[4]?.toLowerCase();
	return {
		major: Number(match[1]),
		minor: Number(match[2]),
		patch: Number(match[3]),
		stage: stage === "beta" || stage === "rc" ? stage : null,
		n: match[5] === undefined ? null : Number(match[5]),
	};
}

/** The normalized release id: lowercase, hyphenated stage (`2.5.0-RC1` → `2.5.0-rc-1`). */
export function versionId(version: Version): string {
	const base = `${version.major}.${version.minor}.${version.patch}`;
	return version.stage === null
		? base
		: `${base}-${version.stage}-${version.n}`;
}

export function lineOf(version: Version): string {
	return `${version.major}.${version.minor}`;
}

/** No suffix is `stable`; `-beta-N` and `-rc-N` are `beta`, whatever the site's title says. */
export function channelOf(version: Version): Channel {
	return version.stage === null ? "stable" : "beta";
}

const STAGE_RANK: Record<Stage | "stable", number> = {
	beta: 0,
	rc: 1,
	stable: 2,
};

/** Orders by `(major, minor, patch, stage, n)` with `beta < rc < stable`. */
export function compareVersions(a: Version, b: Version): number {
	return (
		a.major - b.major ||
		a.minor - b.minor ||
		a.patch - b.patch ||
		STAGE_RANK[a.stage ?? "stable"] - STAGE_RANK[b.stage ?? "stable"] ||
		(a.n ?? 0) - (b.n ?? 0)
	);
}

/** The id of a label that is not a version: a lowercase slug ("April fools 2025" → `april-fools-2025`). */
export function slugId(label: string): string {
	return label
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}
