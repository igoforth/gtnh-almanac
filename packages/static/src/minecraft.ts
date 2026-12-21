import { compareStrings } from "@gtnh-almanac/schema";
import type { Zip } from "./zip.ts";

/** The vanilla client jar a pack runs on, as its `net.minecraft` patch names it. */
export interface MinecraftJar {
	/** Maven name, e.g. `com.mojang:minecraft:1.7.10:client`. */
	name: string;
	/** Path under a Maven repository (and under `$ALMANAC_CACHE/mojang/libraries/`). */
	path: string;
	urls: string[];
	sha1: string;
	size: number | null;
}

/** Mojang's 1.7.10 client jar, for a pack whose instance has no `net.minecraft` patch to name it (checked 2026-12-20). */
const MINECRAFT_1_7_10: MinecraftJar = {
	name: "com.mojang:minecraft:1.7.10:client",
	path: "com/mojang/minecraft/1.7.10/minecraft-1.7.10-client.jar",
	urls: [
		"https://launcher.mojang.com/v1/objects/e80d9b3bf5085002218d4be59e668bac718abbc6/client.jar",
	],
	sha1: "e80d9b3bf5085002218d4be59e668bac718abbc6",
	size: 5256245,
};

/** `group:artifact:version[:classifier]` → its Maven path. */
function mavenPath(name: string): string | null {
	const [group, artifact, version, classifier] = name.split(":");
	if (!group || !artifact || !version) return null;
	return `${group.replaceAll(".", "/")}/${artifact}/${version}/${artifact}-${version}${classifier ? `-${classifier}` : ""}.jar`;
}

const decode = (bytes: Buffer) => new TextDecoder("utf-8").decode(bytes);

/**
 * The vanilla client jar of the pack's Prism/MultiMC instance (the directory holding `mmc-pack.json`): its
 * `patches/net.minecraft.json` `mainJar`, else Mojang's 1.7.10 jar when `mmc-pack.json` names 1.7.10. `null` for a
 * pack that names neither.
 */
export async function minecraftJar(zip: Zip): Promise<MinecraftJar | null> {
	const roots = zip.names
		.filter((n) => n === "mmc-pack.json" || n.endsWith("/mmc-pack.json"))
		.map((n) => n.slice(0, -"mmc-pack.json".length))
		.sort((a, b) => a.length - b.length || compareStrings(a, b));
	const root = roots[0];
	if (root === undefined) return null;
	const patch = `${root}patches/net.minecraft.json`;
	if (zip.has(patch)) {
		const doc = JSON.parse(decode(await zip.read(patch))) as {
			mainJar?: {
				name?: string;
				downloads?: {
					artifact?: { url?: string; sha1?: string; size?: number };
				};
			};
		};
		const main = doc.mainJar;
		const artifact = main?.downloads?.artifact;
		const path = main?.name === undefined ? null : mavenPath(main.name);
		if (
			main?.name !== undefined &&
			path !== null &&
			artifact?.sha1 !== undefined
		)
			return {
				name: main.name,
				path,
				urls: artifact.url === undefined ? [] : [artifact.url],
				sha1: artifact.sha1,
				size: artifact.size ?? null,
			};
	}
	const pack = JSON.parse(decode(await zip.read(`${root}mmc-pack.json`))) as {
		components?: { uid?: string; version?: string }[];
	};
	const version = pack.components?.find(
		(c) => c.uid === "net.minecraft",
	)?.version;
	return version === "1.7.10" ? MINECRAFT_1_7_10 : null;
}
