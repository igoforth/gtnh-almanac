import { execFile } from "node:child_process";
import { access, mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Jdk } from "@gtnh-almanac/catalog";
import { fetchFile, type Log } from "./fetch.ts";

const run = promisify(execFile);
const exists = (path: string) =>
	access(path).then(
		() => true,
		() => false,
	);

/**
 * The `java` binary for a JDK major: `$ALMANAC_JDK_<major>`, then `$JAVA_HOME_<major>_X64` (actions/setup-java),
 * then a Temurin build the harness downloaded into `<cache>/jdk/<major>` (Adoptium API, sha256-checked).
 */
export async function resolveJava(
	jdk: Jdk,
	cache: string,
	log: Log,
): Promise<string> {
	for (const home of [
		process.env[`ALMANAC_JDK_${jdk}`],
		process.env[`JAVA_HOME_${jdk}_X64`],
	]) {
		if (home && (await exists(join(home, "bin", "java"))))
			return join(home, "bin", "java");
	}
	const dir = join(cache, "jdk", String(jdk));
	const java = join(dir, "bin", "java");
	if (await exists(java)) return java;

	const arch = process.arch === "arm64" ? "aarch64" : "x64";
	const api = `https://api.adoptium.net/v3/assets/latest/${jdk}/hotspot?architecture=${arch}&image_type=jdk&os=linux&vendor=eclipse`;
	const response = await fetch(api);
	if (!response.ok) throw new Error(`GET ${api}: HTTP ${response.status}`);
	const [asset] = (await response.json()) as {
		binary: { package: { link: string; checksum: string; size: number } };
		release_name: string;
	}[];
	if (asset === undefined)
		throw new Error(`Adoptium lists no Temurin ${jdk} for linux/${arch}`);
	log(`  downloading Temurin ${asset.release_name}`);
	const archive = await fetchFile(
		{
			url: asset.binary.package.link,
			size: asset.binary.package.size,
			sha256: asset.binary.package.checksum,
		},
		join(cache, "jdk"),
		".tar.gz",
		log,
	);

	const staging = `${dir}.unpacking`;
	await rm(staging, { recursive: true, force: true });
	await mkdir(staging, { recursive: true });
	await run("tar", ["-xzf", archive.path, "-C", staging]);
	const [inner] = await readdir(staging);
	if (inner === undefined)
		throw new Error(`${archive.path} unpacked to nothing`);
	await rm(dir, { recursive: true, force: true });
	await rename(join(staging, inner), dir);
	await rm(staging, { recursive: true, force: true });
	return java;
}
