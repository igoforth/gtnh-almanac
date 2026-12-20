import {
	compareVersions,
	lineOf,
	type Version,
	versionId,
} from "@gtnh-almanac/schema";
import type { ReleaseOverride, Status } from "./schema.ts";

export interface Assignment {
	status: Status;
	reason: string | null;
}

/**
 * The support status of one release (DESIGN §15.2).
 *
 * - A stable at or after `enabledFrom` is `active`; an older one is `pending`.
 * - A beta/RC is `on-demand` once its line has a stable. Before that it follows the stable rule.
 * - A label that is not a version is `excluded`.
 * - A reviewed override's status wins over the rules.
 */
export function assignStatus(
	version: Version | null,
	versions: readonly Version[],
	enabledFrom: Version,
	override: ReleaseOverride | undefined,
): Assignment {
	if (override?.status !== undefined)
		return { status: override.status, reason: override.reason ?? null };
	if (version === null)
		return {
			status: "excluded",
			reason:
				"the label is not a version, so it has no place in the release order",
		};

	if (version.stage !== null) {
		const line = lineOf(version);
		const firstStable = versions
			.filter((v) => v.stage === null && lineOf(v) === line)
			.sort(compareVersions)[0];
		if (firstStable !== undefined) {
			return {
				status: "on-demand",
				reason: `line ${line} has shipped stable ${versionId(firstStable)}`,
			};
		}
	}

	if (compareVersions(version, enabledFrom) >= 0)
		return { status: "active", reason: null };
	return {
		status: "pending",
		reason: `older than enabledFrom ${versionId(enabledFrom)}; waits for its GT API era adapter`,
	};
}
