// What the client sees. Everything in shape/ is hashed into gameKey (DESIGN §10): a change here relaunches the game.
import { createHash } from "node:crypto";
import type { Jdk } from "@gtnh-almanac/catalog";

export const CLIENT_HEAP = { min: "2G", max: "7G" } as const;

/** The offline account the client plays as (DESIGN §11.4). */
export const ACCOUNT_NAME = "almanac";

/** The run's language: the client exports en_US; other languages resolve statically (DESIGN §12.5). */
export const CLIENT_LANG = "en_US";

/** Icon cell size in pixels (`almanac.icons.size`, DESIGN §12.2). */
export const ICON_SIZE = 32;

/** The game window, as a launcher passes it with `--width` and `--height`. */
export const WINDOW = { width: 854, height: 480 } as const;

/** The virtual screen and renderer: Xvfb with Mesa llvmpipe, so every runner renders icons the same way. */
export const XVFB_SCREEN = "1280x720x24";
export const HEADLESS_ENV = {
	LIBGL_ALWAYS_SOFTWARE: "1",
	GALLIUM_DRIVER: "llvmpipe",
} as const;

/** OpenAL Soft's null backend: the client needs no sound device, and a runner has none. */
export const CLIENT_ENV = { ALSOFT_DRIVERS: "null" } as const;

/**
 * The offline UUID of a player name, without dashes: the md5 of `OfflinePlayer:<name>` with the version-3 and
 * IETF variant bits set, as Java's `UUID.nameUUIDFromBytes` computes it. An offline-mode server derives the same
 * UUID from the name, so the client's session and the server's player agree.
 */
export function offlineUuid(name: string): string {
	const md5 = createHash("md5").update(`OfflinePlayer:${name}`).digest();
	md5[6] = ((md5[6] as number) & 0x0f) | 0x30;
	md5[8] = ((md5[8] as number) & 0x3f) | 0x80;
	return md5.toString("hex");
}

/** The `options.txt` keys the harness sets: a quiet, small, unpaused client in the run's language. */
export function clientOptions(lang: string): Record<string, string> {
	return {
		lang,
		renderDistance: "2",
		soundCategory_master: "0.0",
		pauseOnLostFocus: "false",
		fullscreen: "false",
		maxFps: "20",
		snooperEnabled: "false",
		// The icon collectors render into framebuffers.
		fboEnable: "true",
	};
}

/** Sets `options` in an `options.txt`, keeping every other line where it was; missing keys go at the end. */
export function mergeOptions(
	existing: string | null,
	options: Record<string, string>,
): string {
	const lines = (existing ?? "").split(/\r?\n/).filter((l) => l !== "");
	const seen = new Set<string>();
	const merged = lines.map((line) => {
		const key = line.split(":", 1)[0] as string;
		const value = options[key];
		if (value === undefined) return line;
		seen.add(key);
		return `${key}:${value}`;
	});
	for (const [key, value] of Object.entries(options))
		if (!seen.has(key)) merged.push(`${key}:${value}`);
	return `${merged.join("\n")}\n`;
}

/** JVM flags we add in front of the pack's own `+jvmArgs`. */
export function clientJvmFlags(jdk: Jdk): string[] {
	return [
		`-Xms${CLIENT_HEAP.min}`,
		`-Xmx${CLIENT_HEAP.max}`,
		...(jdk === 25 ? ["-XX:+UseCompactObjectHeaders"] : []),
	];
}

/** The exporter's system properties that shape the client's output (DESIGN §12.2). */
export function clientExportProperties(lang: string): string[] {
	return [`-Dalmanac.lang=${lang}`, `-Dalmanac.icons.size=${ICON_SIZE}`];
}
