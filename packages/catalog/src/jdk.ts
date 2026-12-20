export const LTS_JDKS = [17, 21, 25] as const;
export type Jdk = (typeof LTS_JDKS)[number];

/** The highest LTS JDK that is ≤ the pack's `maxJavaVersion` (DESIGN §11.2); `null` below 17. */
export function jdkFor(maxJava: number): Jdk | null {
	let chosen: Jdk | null = null;
	for (const jdk of LTS_JDKS) if (jdk <= maxJava) chosen = jdk;
	return chosen;
}
