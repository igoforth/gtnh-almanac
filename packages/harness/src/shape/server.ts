// What the server sees. Everything in shape/ is hashed into gameKey (DESIGN §10): a change here relaunches the game.
import type { Jdk } from "@gtnh-almanac/catalog";

export const SERVER_HEAP = { min: "2G", max: "5G" } as const;

/** `server.properties` for a headless export (DESIGN §11.3). */
export function serverProperties(port: number): string {
	return [
		"online-mode=false",
		`server-port=${port}`,
		"server-ip=127.0.0.1",
		"level-name=world",
		"level-type=FLAT",
		"generate-structures=false",
		"difficulty=0",
		"spawn-monsters=false",
		"spawn-animals=false",
		"view-distance=4",
		"white-list=false",
		"enable-command-block=false",
		"max-players=2",
		"",
	].join("\n");
}

export const EULA = "eula=true\n";

/** JVM flags we add in front of the pack's own argument file. */
export function serverJvmFlags(jdk: Jdk): string[] {
	return [
		`-Xms${SERVER_HEAP.min}`,
		`-Xmx${SERVER_HEAP.max}`,
		...(jdk === 25 ? ["-XX:+UseCompactObjectHeaders"] : []),
	];
}
