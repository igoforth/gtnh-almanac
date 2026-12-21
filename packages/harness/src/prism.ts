import { readFile } from "node:fs/promises";
import { join } from "node:path";

// The launch description of a MultiMC/Prism instance (DESIGN §11.4 step 1): `mmc-pack.json` gives the component
// order, and each component's `patches/<uid>.json` adds libraries, JVM arguments, tweakers, the main class and the
// game arguments. The rules follow Prism Launcher's `LaunchProfile` and `Library`, so this launches what Prism would.

export interface Rule {
	action: "allow" | "disallow";
	os?: { name?: string };
}

export interface Artifact {
	url?: string;
	sha1?: string;
	size?: number;
	path?: string;
}

export interface PatchLibrary {
	name: string;
	url?: string;
	downloads?: { artifact?: Artifact; classifiers?: Record<string, Artifact> };
	natives?: Record<string, string>;
	extract?: { exclude?: string[] };
	rules?: Rule[];
	"MMC-hint"?: string;
	"MMC-absoluteUrl"?: string;
}

export interface AssetIndexRef {
	id: string;
	url: string;
	sha1?: string;
	size?: number;
	totalSize?: number;
}

export interface Patch {
	uid?: string;
	version?: string;
	mainClass?: string;
	minecraftArguments?: string;
	mainJar?: PatchLibrary;
	assetIndex?: AssetIndexRef;
	libraries?: PatchLibrary[];
	"+libraries"?: PatchLibrary[];
	"+jvmArgs"?: string[];
	"+tweakers"?: string[];
	jarMods?: unknown[];
	"+agents"?: unknown[];
}

export interface Component {
	uid: string;
	version: string | null;
	patch: Patch;
}

/** What a library resolves to on this platform. */
export interface ResolvedLibrary {
	name: string;
	/** A path under the shared library cache, or, for `local`, a path under the instance's `libraries/`. */
	path: string;
	local: boolean;
	/** Download candidates, first to last. */
	urls: string[];
	sha1: string | null;
	size: number | null;
	/** Path prefixes left out when a native library is extracted. */
	exclude: string[];
}

export interface LaunchSpec {
	components: string[];
	minecraftVersion: string | null;
	mainClass: string;
	minecraftArguments: string;
	jvmArgs: string[];
	tweakers: string[];
	/** Classpath libraries in launch order; the main jar goes after them. */
	libraries: ResolvedLibrary[];
	/** Native libraries, extracted into the natives directory per launch. */
	natives: ResolvedLibrary[];
	mainJar: ResolvedLibrary | null;
	assetIndex: AssetIndexRef | null;
}

/** Prism's runtime context: the system name and the JVM architecture. */
export interface Platform {
	system: string;
	arch: "x86_64" | "x86" | "arm64" | "arm32";
}

export const hostPlatform = (): Platform => ({
	system:
		process.platform === "darwin"
			? "osx"
			: process.platform === "win32"
				? "windows"
				: "linux",
	arch:
		process.arch === "arm64"
			? "arm64"
			: process.arch === "arm"
				? "arm32"
				: process.arch === "ia32"
					? "x86"
					: "x86_64",
});

/** Hosts tried for a pack library after its own URL (DESIGN §11.4 step 2), in order. */
export const LIBRARY_HOSTS = [
	"https://nexus.gtnewhorizons.com/repository/public/",
	"https://maven.minecraftforge.net/",
	"https://libraries.minecraft.net/",
	"https://repo1.maven.org/maven2/",
] as const;

/**
 * Repositories whose GitHub release assets stand in for a library that no Maven host serves any more, by
 * `group:artifact`. The packs 2.4.0–2.5.1 need these; the assets equal the jars in their server packs (checked
 * 2026-12-21).
 */
const RELEASE_REPOSITORIES: Readonly<Record<string, string>> = {
	"com.github.GTNewHorizons:lwjgl3ify": "GTNewHorizons/lwjgl3ify",
	"net.minecraft:launchwrapper": "GTNewHorizons/LegacyLauncher",
};

/** The GitHub release asset of a library in `RELEASE_REPOSITORIES`, tried after every Maven host. */
function releaseAsset(name: string, path: string): string | undefined {
	const { group, artifact, version } = parseCoordinate(name);
	const repository = RELEASE_REPOSITORIES[`${group}:${artifact}`];
	if (repository === undefined) return undefined;
	const file = path.slice(path.lastIndexOf("/") + 1);
	return `https://github.com/${repository}/releases/download/${version}/${file}`;
}

/** `group:artifact:version[:classifier][@ext]` split into its parts. */
export function parseCoordinate(name: string): {
	group: string;
	artifact: string;
	version: string;
	classifier: string | null;
	ext: string;
} {
	const [coordinate = "", ext = "jar"] = name.split("@");
	const [group, artifact, version, classifier] = coordinate.split(":");
	if (!group || !artifact || !version)
		throw new Error(`not a Maven coordinate: ${name}`);
	return { group, artifact, version, classifier: classifier ?? null, ext };
}

/** The Maven repository path of a coordinate, with `classifier` overriding the coordinate's own. */
export function mavenPath(name: string, classifier?: string): string {
	const c = parseCoordinate(name);
	const cls = classifier ?? c.classifier;
	const file = `${c.artifact}-${c.version}${cls ? `-${cls}` : ""}.${c.ext}`;
	return `${c.group.replaceAll(".", "/")}/${c.artifact}/${c.version}/${file}`;
}

/** `group:artifact[:classifier]`: two libraries with the same prefix are one library in two versions. */
function artifactPrefix(name: string): string {
	const c = parseCoordinate(name);
	return `${c.group}:${c.artifact}${c.classifier ? `:${c.classifier}` : ""}`;
}

const legacyArch = (p: Platform) => p.arch === "x86_64" || p.arch === "x86";

/** Prism's `RuntimeContext::classifierMatches`: `<system>-<arch>`, or the bare system on x86 and x86_64. */
export const classifierMatches = (target: string, p: Platform) =>
	target === `${p.system}-${p.arch}` || (legacyArch(p) && target === p.system);

/** The last rule whose `os` matches (or that has none) decides; a library with rules is disallowed by default. */
export function rulesAllow(rules: readonly Rule[] | undefined, p: Platform) {
	if (rules === undefined || rules.length === 0) return true;
	let action: Rule["action"] = "disallow";
	for (const rule of rules)
		if (rule.os?.name === undefined || classifierMatches(rule.os.name, p))
			action = rule.action;
	return action === "allow";
}

/** The native classifier a library names for this platform, with `${arch}` filled in, or null. */
export function nativeClassifier(
	lib: PatchLibrary,
	p: Platform,
): string | null {
	if (lib.natives === undefined) return null;
	const raw =
		lib.natives[`${p.system}-${p.arch}`] ??
		(legacyArch(p) ? lib.natives[p.system] : undefined);
	if (raw === undefined) return null;
	return raw.replaceAll("${arch}", p.arch === "x86" ? "32" : "64");
}

/** Prism's `Version` order: dot/dash-separated parts, numerically where both parts are numbers. */
export function compareVersions(a: string, b: string): number {
	const pa = a.split(/[.\-_+]/);
	const pb = b.split(/[.\-_+]/);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const x = pa[i] ?? "";
		const y = pb[i] ?? "";
		if (x === y) continue;
		if (/^\d+$/.test(x) && /^\d+$/.test(y)) return Number(x) - Number(y);
		if (x === "") return -1;
		if (y === "") return 1;
		return x < y ? -1 : 1;
	}
	return 0;
}

const withSlash = (url: string) => (url.endsWith("/") ? url : `${url}/`);

/**
 * The path a library's own URL has below its Maven host, or null for any other host. A patch can store a library
 * under another path than its URL's: `lwjgl-jemalloc-natives-linux` comes from `lwjgl-jemalloc`'s directory.
 */
const hostedPath = (url: string | undefined): string | null => {
	const host = LIBRARY_HOSTS.find((h) => url?.startsWith(h));
	return host === undefined ? null : (url as string).slice(host.length);
};

/** Where a library comes from: its own URL first, then each fallback host, then a GitHub release asset. */
export function resolveLibrary(
	lib: PatchLibrary,
	p: Platform,
	hosts: readonly string[] = LIBRARY_HOSTS,
): ResolvedLibrary {
	const classifier = nativeClassifier(lib, p);
	const exclude = lib.extract?.exclude ?? [];
	if (lib["MMC-hint"] === "local") {
		const c = parseCoordinate(lib.name);
		const cls = classifier ?? c.classifier;
		return {
			name: lib.name,
			path: `${c.artifact}-${c.version}${cls ? `-${cls}` : ""}.${c.ext}`,
			local: true,
			urls: [],
			sha1: null,
			size: null,
			exclude,
		};
	}
	const artifact =
		classifier === null
			? lib.downloads?.artifact
			: lib.downloads?.classifiers?.[classifier];
	const path = artifact?.path ?? mavenPath(lib.name, classifier ?? undefined);
	const paths = [hostedPath(artifact?.url), path].filter((x) => x !== null);
	const urls = [
		lib["MMC-absoluteUrl"],
		artifact?.url,
		lib.url === undefined ? undefined : `${withSlash(lib.url)}${path}`,
		...paths.flatMap((x) => hosts.map((h) => `${withSlash(h)}${x}`)),
		releaseAsset(lib.name, path),
	].filter((u): u is string => u !== undefined && u !== "");
	return {
		name: lib.name,
		path,
		local: false,
		urls: [...new Set(urls)],
		sha1: artifact?.sha1 ?? null,
		size: artifact?.size ?? null,
		exclude,
	};
}

interface MmcPack {
	components: { uid: string; version?: string; disabled?: boolean }[];
}

/** A component that `mmc-pack.json` lists but `patches/` lacks; Prism fetches those from its meta server. */
export type LoadPatch = (uid: string, version: string | null) => Promise<Patch>;

const noPatch: LoadPatch = (uid) =>
	Promise.reject(new Error(`the instance has no patches/${uid}.json`));

/** The instance's enabled components in `mmc-pack.json` order, each with its patch. */
export async function readInstance(
	root: string,
	loadMissing: LoadPatch = noPatch,
): Promise<Component[]> {
	const pack = JSON.parse(
		await readFile(join(root, "mmc-pack.json"), "utf8"),
	) as MmcPack;
	if (!Array.isArray(pack.components))
		throw new Error(`${root}/mmc-pack.json lists no components`);
	const components: Component[] = [];
	for (const c of pack.components) {
		if (c.disabled === true) continue;
		const text = await readFile(
			join(root, "patches", `${c.uid}.json`),
			"utf8",
		).catch(() => null);
		const patch =
			text === null
				? await loadMissing(c.uid, c.version ?? null)
				: (JSON.parse(text) as Patch);
		components.push({ uid: c.uid, version: c.version ?? null, patch });
	}
	return components;
}

/**
 * Applies the components in order, as Prism's `LaunchProfile` does: the last `mainClass`, `minecraftArguments`,
 * `mainJar` and `assetIndex` win; `+jvmArgs` and `+tweakers` accumulate; a library replaces an earlier one with the
 * same `group:artifact[:classifier]` only when its version is higher, and keeps the earlier one's place.
 */
export function resolveLaunch(
	components: readonly Component[],
	p: Platform,
	hosts: readonly string[] = LIBRARY_HOSTS,
): LaunchSpec {
	let mainClass: string | undefined;
	let minecraftArguments: string | undefined;
	let mainJar: PatchLibrary | undefined;
	let assetIndex: AssetIndexRef | undefined;
	const jvmArgs: string[] = [];
	const tweakers: string[] = [];
	const libraries: PatchLibrary[] = [];
	const natives: PatchLibrary[] = [];

	for (const { uid, patch } of components) {
		for (const field of ["jarMods", "+agents"] as const)
			if ((patch[field]?.length ?? 0) > 0)
				throw new Error(
					`patches/${uid}.json uses ${field}, which the launcher does not support`,
				);
		mainClass = patch.mainClass || mainClass;
		minecraftArguments = patch.minecraftArguments || minecraftArguments;
		mainJar = patch.mainJar ?? mainJar;
		assetIndex = patch.assetIndex ?? assetIndex;
		jvmArgs.push(...(patch["+jvmArgs"] ?? []));
		tweakers.push(...(patch["+tweakers"] ?? []));
		for (const lib of [
			...(patch.libraries ?? []),
			...(patch["+libraries"] ?? []),
		]) {
			if (!rulesAllow(lib.rules, p)) continue;
			const native = lib.natives !== undefined;
			if (native && nativeClassifier(lib, p) === null) continue;
			const list = native ? natives : libraries;
			const prefix = artifactPrefix(lib.name);
			const at = list.findIndex((l) => artifactPrefix(l.name) === prefix);
			if (at < 0) list.push(lib);
			else if (
				compareVersions(
					parseCoordinate(lib.name).version,
					parseCoordinate((list[at] as PatchLibrary).name).version,
				) > 0
			)
				list[at] = lib;
		}
	}
	if (mainClass === undefined)
		throw new Error("no component names a main class");
	if (minecraftArguments === undefined)
		throw new Error("no component gives minecraftArguments");
	return {
		components: components.map((c) => c.uid),
		minecraftVersion:
			components.find((c) => c.uid === "net.minecraft")?.version ?? null,
		mainClass,
		minecraftArguments,
		jvmArgs,
		tweakers,
		libraries: libraries.map((l) => resolveLibrary(l, p, hosts)),
		natives: natives.map((l) => resolveLibrary(l, p, hosts)),
		mainJar: mainJar === undefined ? null : resolveLibrary(mainJar, p, []),
		assetIndex: assetIndex ?? null,
	};
}

/** The game's arguments: `minecraftArguments` with `${…}` filled in word by word, then one `--tweakClass` per tweaker. */
export function gameArguments(
	spec: Pick<LaunchSpec, "minecraftArguments" | "tweakers">,
	values: Readonly<Record<string, string>>,
): string[] {
	const args = spec.minecraftArguments
		.split(/\s+/)
		.filter((w) => w !== "")
		.map((word) =>
			word.replace(
				/\$\{(\w+)\}/g,
				(token, key: string) => values[key] ?? token,
			),
		);
	return [...args, ...spec.tweakers.flatMap((t) => ["--tweakClass", t])];
}
