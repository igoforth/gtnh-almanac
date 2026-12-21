import {
	canonicalJson,
	FLUID_DISPLAY_REGISTRIES,
	itemKey,
	type Json,
	type raw,
	subjectRef,
	WILDCARD_META,
} from "@gtnh-almanac/schema";
import type { Findings } from "./findings.ts";
import { type Model, TOOLTIP_MODES, type TooltipMode } from "./model.ts";

/**
 * Tooltips (DESIGN §5.3): one row per subject, language and mode. Subjects resolve as names do, so NBT
 * identity follows the same rules, and the tooltip of a stack whose NBT is data is left out. An empty
 * `plain` body writes no row; `shift` and `ctrl` are written when present, since they differ from `plain`.
 */
export function addTooltips(
	model: Model,
	lang: string,
	records: readonly raw.RawRecord<"tooltips">[],
	findings: Findings,
): void {
	let display = 0;
	let dataNbt = 0;
	for (const t of records) {
		if (FLUID_DISPLAY_REGISTRIES.has(t.item.r)) {
			display++;
			continue;
		}
		if (t.item.m === WILDCARD_META) continue;
		const modes: Partial<Record<TooltipMode, string>> = {};
		for (const mode of TOOLTIP_MODES) {
			const lines = t[mode];
			if (lines === undefined || (mode === "plain" && lines.length === 0))
				continue;
			modes[mode] = canonicalJson(lines);
		}
		if (Object.keys(modes).length === 0) continue;
		const r = model.resolveStack({ ...t.item, n: 1 });
		if (r.nbt !== null) {
			dataNbt++;
			continue;
		}
		model.addTooltip(subjectRef(r.kind, r.key), lang, {
			content: canonicalJson(modes as Json),
			modes,
		});
	}
	if (display > 0)
		findings.note(`tooltips: ${display} fluid display entries left out`);
	if (dataNbt > 0)
		findings.note(
			`tooltips: ${dataNbt} tooltips of stacks whose NBT is not identity left out`,
		);
}

/**
 * Multiblock structures (DESIGN §5.3). The controller resolves as a subject; data NBT on it stays data, so
 * the structure belongs to the item. The palette is stored as `{block, item}` keys (world form, then the placed item or null), and the runs must cover the box
 * exactly with palette indices that exist, or the record is rejected.
 */
export function addStructures(
	model: Model,
	records: readonly raw.RawRecord<"structures">[],
	findings: Findings,
): void {
	let conflicts = 0;
	for (const s of records) {
		const [sx, sy, sz] = s.size;
		const cells = sx * sy * sz;
		let covered = 0;
		let badIndex = false;
		for (let i = 0; i + 1 < s.runs.length; i += 2) {
			if ((s.runs[i] as number) >= s.palette.length) badIndex = true;
			covered += s.runs[i + 1] as number;
		}
		const controller = `${s.controller.r}@${s.controller.m}`;
		if (s.runs.length % 2 !== 0 || badIndex || covered !== cells) {
			findings.reject(
				"client/structures",
				`structures: ${controller} runs cover ${covered} of ${cells} cells${badIndex ? " or name a palette entry that does not exist" : ""}`,
			);
			continue;
		}
		if (s.controller.m === WILDCARD_META) {
			findings.reject(
				"client/structures",
				`structures: controller ${controller} has the wildcard meta`,
			);
			continue;
		}
		const r = model.resolveStack({ ...s.controller, n: 1 });
		const tiers = [...new Set(s.tiers)].sort((a, b) => a - b);
		const row = {
			controller: subjectRef(r.kind, r.key),
			tiers: canonicalJson(tiers),
			maxTier: s.maxTier,
			size: canonicalJson(s.size),
			origin: canonicalJson(s.origin),
			facing: s.facing,
			palette: canonicalJson(
				s.palette.map((b) => ({
					block: itemKey(b.r, b.m),
					item: b.item === undefined ? null : itemKey(b.item.r, b.item.m),
				})),
			),
			runs: canonicalJson(s.runs),
		};
		if (!model.addStructure({ ...row, content: canonicalJson(row) }))
			conflicts++;
	}
	if (conflicts > 0)
		findings.note(
			`structures: ${conflicts} records repeat a controller and tiers with other content; the smallest is kept`,
		);
}

/** Chisel carving groups (DESIGN §5.3): the group with its ore, and members as item subjects. */
export function addCarving(
	model: Model,
	records: readonly raw.RawRecord<"chisel">[],
): void {
	for (const c of records) model.addCarving(c.group, c.ore ?? null, c.members);
}

/** Block colours, light and textures (DESIGN §5.3); the block is the item `<registry>@<meta>`. */
export function addBlocks(
	model: Model,
	records: readonly raw.RawRecord<"blocks">[],
): void {
	for (const b of records) {
		const row = {
			color: b.color,
			colorTop: b.top ?? null,
			light: b.light,
			falls: b.falls,
			texture: b.texture,
			textureTop: b.textureTop ?? null,
		};
		model.addBlock(b.block.r, b.block.m, {
			...row,
			content: canonicalJson(row),
		});
	}
}
