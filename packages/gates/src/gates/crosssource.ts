import { Findings, percent } from "../findings.ts";
import type { Candidate } from "../types.ts";

/**
 * G5 cross-source (DESIGN §14), from the build report's cross-check. Per GT map, the server's recipes are
 * compared with what NEI's GT pages draw, by comparison key (DESIGN §6.4); crafting and smelting by count
 * against their NEI pages. It reports, and fails only a map that has server recipes NEI could show and no NEI
 * recipe at all: a map the client never drew.
 *
 * Subject: the map's category key, for example `gt:gt.recipe.assembler`.
 *
 * `null` when the build has no cross-check: its client side did not count, or it was built before the
 * builder compared recipes.
 */
export function crossSource(
	candidate: Candidate,
): { findings: Findings; summary: string } | null {
	const cross = candidate.report.crossCheck;
	if (typeof cross?.maps !== "object") return null;
	const findings = new Findings();
	let full = 0;
	let differ = 0;
	let undrawn = 0;
	let serverKeys = 0;
	let matchedKeys = 0;
	for (const [map, m] of Object.entries(cross.maps)) {
		serverKeys += m.server;
		matchedKeys += m.matched;
		const counts = `${m.server} server, ${m.nei} NEI, ${m.matched} in both, ${m.hidden} hidden on the server, ${m.pages} NEI pages`;
		// Hard only when NEI has a page for the map and drew nothing on it. GT shows some maps through another one
		// (2.9.3: gt.recipe.cuttingsaw through gt.recipe.fakecuttingsaw) or not at all; those are notes.
		if (m.server > 0 && m.nei === 0 && m.pages > 0) {
			undrawn++;
			findings.fail(map, `no NEI recipes on its NEI page: ${counts}`);
		} else if (m.server > 0 && m.pages === 0) {
			differ++;
			findings.note(`${map}: no NEI page shows this map: ${counts}`);
		} else if (m.matched > 0 && m.matched === m.server && m.matched === m.nei) {
			full++;
		} else {
			differ++;
			findings.note(`${map}: ${counts}`);
		}
	}
	for (const [family, f] of Object.entries(cross.families))
		findings.note(`${family}: ${f.server} registered, ${f.nei} drawn by NEI`);
	const share =
		serverKeys === 0 ? "" : ` (${percent(matchedKeys / serverKeys)})`;
	return {
		findings,
		summary: `${Object.keys(cross.maps).length} GT maps: ${full} match, ${differ} differ, ${undrawn} without NEI recipes; ${matchedKeys} of ${serverKeys} server comparison keys drawn by NEI${share}`,
	};
}
