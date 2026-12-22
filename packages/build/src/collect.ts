import {
	compareVersions,
	comparisonKey,
	FLUID_DISPLAY_REGISTRIES,
	gtCategoryKey,
	neiCategoryKeys,
	parseVersion,
	type raw,
	stackKey,
	subjectRef,
	WILDCARD_META,
} from "@gtnh-almanac/schema";
import { z } from "zod";
import aliasData from "../data/category-aliases.json" with { type: "json" };
import mergedData from "../data/merged-outputs.json" with { type: "json" };
import rotatingData from "../data/rotating-examples.json" with { type: "json" };
import unorderedData from "../data/unordered-outputs.json" with {
	type: "json",
};
import { type CrossCheck, CrossCheckCollector } from "./crosscheck.ts";
import {
	addBlocks,
	addCarving,
	addStructures,
	addTooltips,
} from "./descriptive.ts";
import type { Findings } from "./findings.ts";
import { addGeneration } from "./generation.ts";
import { addGuide } from "./guide.ts";
import { collectImages, collectTextures, type ImageSet } from "./images.ts";
import { Model, nbtOf } from "./model.ts";
import { addQuestBook } from "./quests.ts";
import {
	type CollectorRead,
	MAX_ERRORS,
	type RawSideInput,
	readCollector,
	readQuestLines,
	readSide,
	readStaticCollector,
	readStaticSide,
	type SideMissing,
	type StaticInput,
} from "./raw.ts";
import {
	addNatural,
	addOverclocks,
	addThaumcraft,
	NATURAL_FAMILIES,
} from "./registries.ts";
import { expectedCollectors, REGISTRY_NEI_HANDLERS } from "./sources.ts";

const Aliases = z.strictObject({
	aliases: z.array(
		z.strictObject({
			/** The spelling older releases use. */
			from: z.string().min(1),
			/** The newest spelling: the canonical map id. */
			to: z.string().min(1),
			/** The alias applies to releases ordered before this one. */
			before: z
				.string()
				.refine((v) => parseVersion(v) !== null, "not a version"),
		}),
	),
});
const ALIASES = Aliases.parse(aliasData).aliases;

/**
 * GT maps where the game lists some recipes' outputs in a different order at each launch. The outputs of the whole
 * map are sorted like an NEI page's (DESIGN §6.4); every other registry family keeps the game's order. Which recipes
 * those are: the ones with an input in `unstableInputs` (a registry name, or one with its meta), or all of them.
 */
const UNORDERED_OUTPUTS = new Map(
	z
		.strictObject({
			maps: z.array(
				z.strictObject({
					id: z.string().min(1),
					unstableInputs: z.union([
						z.literal("all"),
						z.array(z.string().min(1)),
					]),
					reason: z.string().min(1),
				}),
			),
		})
		.parse(unorderedData)
		.maps.map((m) => [m.id, m.unstableInputs]),
);

const hasInput = (
	slots: readonly (raw.Slot | null)[],
	names: readonly string[],
): boolean =>
	slots.some(
		(s) =>
			s !== null &&
			"r" in s.i &&
			(names.includes(s.i.r) || names.includes(`${s.i.r}@${s.i.m}`)),
	);

/**
 * Slots where an NEI page draws the current entry of a rotating list instead of a part of the recipe, by handler
 * class, as `<side>/<index in the raw list>`. The entry depends on the clock, so these slots are left out
 * (DESIGN §6.4).
 */
const ROTATING_EXAMPLES = new Map(
	z
		.strictObject({
			pages: z.array(
				z.strictObject({
					handlerClass: z.string().min(1),
					slots: z
						.array(
							z.strictObject({
								side: z.enum(["in", "out", "other"]),
								index: z.int().min(0),
							}),
						)
						.min(1),
					reason: z.string().min(1),
				}),
			),
		})
		.parse(rotatingData)
		.pages.map((p) => [
			p.handlerClass,
			new Set(p.slots.map((s) => `${s.side}/${s.index}`)),
		]),
);

/**
 * NEI pages, by handler class, that split a recipe's products between `out` and `other` differently from one
 * export to the next. Their `other` slots are stored as outputs (DESIGN §6.4).
 */
const MERGED_OUTPUTS = new Set(
	z
		.strictObject({
			pages: z.array(
				z.strictObject({
					handlerClass: z.string().min(1),
					reason: z.string().min(1),
				}),
			),
		})
		.parse(mergedData)
		.pages.map((p) => p.handlerClass),
);

/** The canonical GT map id for a native spelling in `release` (DESIGN §6.3). */
export function canonicalMapId(native: string, release: string): string {
	const version = parseVersion(release);
	if (version === null) return native;
	for (const alias of ALIASES) {
		const before = parseVersion(alias.before);
		if (
			alias.from === native &&
			before !== null &&
			compareVersions(version, before) < 0
		)
			return alias.to;
	}
	return native;
}

/**
 * How each side's run ended: `ok` or `failed` from its run.json; `unfinished` when it has a run.json but no
 * `done` marker; `absent` when it has no run.json, so it did not run.
 */
export type SideState = { status: "ok" | "failed" | "unfinished" | "absent" };

export interface Collected {
	model: Model;
	/** The game sides and the static stage (DESIGN §3). */
	sides: Record<"server" | "client" | "static", SideState>;
	images: ImageSet;
	/** Gate G5's comparison; `null` when the client side does not count, so NEI drew nothing. */
	crossCheck: CrossCheck | null;
	release: string;
	languages: string[];
	/** `<side>/<collector>` → rows that failed their schema. */
	invalid: Record<string, number>;
	errors: string[];
	notes: string[];
}

const isInput = (input: RawSideInput | SideMissing): input is RawSideInput =>
	"run" in input;
const isStatic = (input: StaticInput | SideMissing): input is StaticInput =>
	"run" in input;

/** Reads a raw export and fills the model, taking each domain from its source (DESIGN §4). */
export async function collect(rawDir: string): Promise<Collected> {
	const server = await readSide(rawDir, "server");
	const client = await readSide(rawDir, "client");
	const statics = await readStaticSide(rawDir);
	const runs = [
		...[server, client].filter(isInput).map((s) => s.run),
		...(isStatic(statics) ? [statics.run] : []),
	];
	const releases = [...new Set(runs.map((r) => r.release))];
	if (releases.length === 0)
		throw new Error(`${rawDir}: neither side nor the static stage ran`);
	if (releases.length > 1)
		throw new Error(
			`${rawDir}: the sides disagree on the release (${releases.join(", ")})`,
		);
	const release = releases[0] as string;

	const model = new Model();
	const state = (
		input: RawSideInput | StaticInput | SideMissing,
	): SideState => ({
		status: "run" in input ? input.run.status : input.status,
	});
	const out: Collected = {
		model,
		sides: {
			server: state(server),
			client: state(client),
			static: state(statics),
		},
		images: {
			images: new Map(),
			icons: new Map(),
			gaps: new Map(),
			textures: new Map(),
		},
		crossCheck: null,
		release,
		languages: [],
		invalid: {},
		errors: [],
		notes: [],
	};
	const errorsBySource = new Map<string, number>();
	const findings: Findings = {
		reject(source, message) {
			out.invalid[source] = (out.invalid[source] ?? 0) + 1;
			const shown = errorsBySource.get(source) ?? 0;
			if (shown < MAX_ERRORS) out.errors.push(message);
			errorsBySource.set(source, shown + 1);
		},
		note(line) {
			out.notes.push(line);
		},
	};

	for (const [side, input] of [
		["server", server],
		["client", client],
	] as const) {
		const expected = expectedCollectors(side);
		if (!isInput(input)) {
			for (const id of expected)
				model.collectors.push({
					side,
					collector: id,
					status: "absent",
					rows: 0,
					ms: 0,
					notes: [input.reason],
				});
			continue;
		}
		for (const c of input.run.collectors)
			model.collectors.push({
				side,
				collector: c.id,
				status: c.status,
				rows: c.rows,
				ms: c.ms,
				notes: c.notes,
			});
		for (const id of expected) {
			if (!input.run.collectors.some((c) => c.id === id)) {
				model.collectors.push({
					side,
					collector: id,
					status: "absent",
					rows: 0,
					ms: 0,
					notes: ["not reported in run.json"],
				});
			}
		}
	}

	// The static stage's collectors, side `static`, the same way.
	const staticExpected = expectedCollectors("static");
	const staticRows = isStatic(statics)
		? statics.run.collectors
		: staticExpected.map((id) => ({
				id,
				status: "absent" as const,
				rows: 0,
				ms: 0,
				notes: [statics.reason],
			}));
	for (const c of staticRows)
		model.collectors.push({
			side: "static",
			collector: c.id,
			status: c.status,
			rows: c.rows,
			ms: c.ms,
			notes: c.notes,
		});
	if (isStatic(statics))
		for (const id of staticExpected)
			if (!statics.run.collectors.some((c) => c.id === id))
				model.collectors.push({
					side: "static",
					collector: id,
					status: "absent",
					rows: 0,
					ms: 0,
					notes: ["not reported in run.json"],
				});

	const read = async <Id extends raw.RawCollectorId>(
		input: RawSideInput | SideMissing,
		id: Id,
	) => {
		if (!isInput(input)) return [];
		const result = await readCollector(input, id);
		if (result.invalid > 0) out.invalid[`${input.side}/${id}`] = result.invalid;
		out.errors.push(...result.errors);
		return result.records;
	};

	// Mods: both sides.
	for (const [side, input] of [
		["server", server],
		["client", client],
	] as const) {
		for (const mod of await read(input, "mods")) {
			const row = model.mods.get(mod.id) ?? {
				name: mod.name,
				version: mod.version,
				onServer: false,
				onClient: false,
			};
			if (side === "server") row.onServer = true;
			else row.onClient = true;
			if (row.version !== mod.version)
				out.notes.push(
					`mod ${mod.id}: server ${row.version}, client ${mod.version}`,
				);
			model.mods.set(mod.id, row);
		}
	}

	for (const f of await read(server, "fluids")) {
		model.subject("fluid", f.name);
		model.fluids.set(f.name, {
			modId: f.mod,
			temperature: f.temperature,
			density: f.density,
			viscosity: f.viscosity,
			luminosity: f.luminosity,
			gaseous: f.gaseous,
			color: f.color,
			unlocalized: f.unlocalized,
		});
	}

	let emptyOres = 0;
	for (const o of await read(server, "oredict")) {
		if (o.ore === "") emptyOres++;
		else model.addOre(o.ore, o.members);
	}
	if (emptyOres > 0)
		out.notes.push(`oredict: ${emptyOres} ore name "" left out`);

	// The item catalog first: NEI's own NBT entries decide which NBT is identity.
	const neiItems = (await read(client, "nei-items")).sort(
		(a, b) => a.index - b.index,
	);
	let wildcardItems = 0;
	let displayItems = 0;
	for (const entry of neiItems) {
		const s = entry.stack;
		if (s.m === WILDCARD_META) {
			wildcardItems++;
			continue;
		}
		// NEI's picture of a fluid, keyed by a runtime fluid id: the fluid itself is the subject (DESIGN §6.2).
		if (FLUID_DISPLAY_REGISTRIES.has(s.r)) {
			displayItems++;
			continue;
		}
		const key = model.item(s.r, s.m);
		const row = model.items.get(key);
		if (row === undefined) continue;
		row.maxStack ??= entry.maxStack;
		row.block ??= entry.block;
		if (entry.mod !== null) row.modId = entry.mod;
		const nbt = nbtOf(s);
		if (nbt === null) {
			row.inNei = true;
			row.neiIndex ??= entry.index;
		} else {
			const stack = stackKey(key, nbt);
			model.neiStacks.add(stack);
			model.stack(stack, key, nbt);
		}
	}
	if (wildcardItems > 0)
		out.notes.push(
			`nei-items: ${wildcardItems} entries with the wildcard meta left out`,
		);
	if (displayItems > 0)
		out.notes.push(`nei-items: ${displayItems} fluid display entries left out`);

	if (isInput(client)) {
		const lang = client.run.lang;
		out.languages.push(lang);
		let dataNbtNames = 0;
		let displayNames = 0;
		for (const n of await read(client, "names")) {
			if ("fluid" in n) {
				model.addName(model.subject("fluid", n.fluid), lang, n.name);
				continue;
			}
			if (n.item.m === WILDCARD_META) continue;
			if (FLUID_DISPLAY_REGISTRIES.has(n.item.r)) {
				displayNames++;
				continue;
			}
			const r = model.resolveStack({ ...n.item, n: 1 });
			if (r.nbt !== null) {
				dataNbtNames++;
				continue;
			}
			model.addName(subjectRef(r.kind, r.key), lang, n.name);
			const row = r.kind === "item" ? model.items.get(r.key) : undefined;
			// The smallest key wins, so the result does not depend on record order.
			if (
				row !== undefined &&
				(row.unlocalized === null || n.unlocalized < row.unlocalized)
			)
				row.unlocalized = n.unlocalized;
		}
		if (dataNbtNames > 0)
			out.notes.push(
				`names: ${dataNbtNames} names of stacks whose NBT is not identity left out`,
			);
		if (displayNames > 0)
			out.notes.push(`names: ${displayNames} fluid display entries left out`);
		addTooltips(model, lang, await read(client, "tooltips"), findings);
		addStructures(model, await read(client, "structures"), findings);
		addBlocks(model, await read(client, "blocks"));
	}
	addCarving(model, await read(server, "chisel"));
	addGeneration(model, await read(server, "gregtech-veins"), findings);

	// Gate G5 compares the server's registry recipes with what NEI draws, when the client side counts.
	const cross = isInput(client) ? new CrossCheckCollector() : null;
	const present = <T>(slots: readonly (T | null)[]) =>
		slots.filter((s): s is T => s !== null);
	const compared = (
		map: string,
		r: {
			in: readonly (raw.Slot | null)[];
			out: readonly (raw.Slot | null)[];
			eut?: number | undefined;
			ticks?: number | undefined;
		},
	) =>
		comparisonKey({
			map,
			ins: present(r.in).map((s) => model.comparisonSlot(s)),
			outs: present(r.out).map((s) => model.comparisonSlot(s)),
			eut: r.eut ?? null,
			ticks: r.ticks ?? null,
		});

	// GT recipe maps: map records first, wherever they sit in the file.
	const gt = await read(server, "gregtech-maps");
	const mapKey = (native: string) =>
		gtCategoryKey(canonicalMapId(native, release));
	const registryCategory = (
		native: string,
		family: string,
		modId: string,
		grid = false,
	) => ({
		native,
		source: "registry" as const,
		family,
		modId,
		handlerClass: null,
		grid,
		readMode: "registry" as const,
		truncated: false,
	});
	for (const r of gt) {
		if (r.type !== "map") continue;
		const key = mapKey(r.id);
		model.category(key, registryCategory(r.id, "gregtech", "gregtech"));
		for (const m of r.machines) {
			const s = model.resolveStack({ ...m.stack, n: 1 });
			model.addMachine(key, subjectRef(s.kind, s.key), m.multiblock);
		}
	}
	for (const r of gt) {
		if (r.type !== "recipe") continue;
		const key = mapKey(r.map);
		cross?.serverRecipe(
			key,
			compared(canonicalMapId(r.map, release), r),
			r.hidden,
		);
		if (!model.categories.has(key)) {
			model.category(key, registryCategory(r.map, "gregtech", "gregtech"));
			out.notes.push(
				`gregtech-maps: recipes name map ${r.map}, which has no map record`,
			);
		}
		const unstable = UNORDERED_OUTPUTS.get(canonicalMapId(r.map, release));
		model.addRecipe(
			{
				category: key,
				gtCategory: r.category,
				eut: r.eut,
				ticks: r.ticks,
				special: r.special,
				extra: r.extra,
				displayOnly: r.fake,
				hidden: r.hidden,
			},
			[
				...model.orderedSlots("in", r.in),
				...(unstable === undefined
					? model.orderedSlots("out", r.out)
					: model.sortedSlots("out", r.out, {
							positions: unstable !== "all" && !hasInput(r.in, unstable),
						})),
			],
		);
	}

	const crafting = await read(server, "crafting");
	cross?.family("minecraft:crafting", "server", crafting.length);
	if (crafting.length > 0)
		model.category(
			"minecraft:crafting",
			registryCategory("minecraft:crafting", "crafting", "minecraft", true),
		);
	for (const r of crafting) {
		const output = model.slot("out", 0, { i: r.out });
		model.addRecipe(
			r.shape === "shaped"
				? { category: "minecraft:crafting", width: r.width, height: r.height }
				: { category: "minecraft:crafting" },
			[...model.orderedSlots("in", r.in), output],
		);
	}

	const smelting = await read(server, "smelting");
	cross?.family("minecraft:smelting", "server", smelting.length);
	if (smelting.length > 0)
		model.category(
			"minecraft:smelting",
			registryCategory("minecraft:smelting", "smelting", "minecraft"),
		);
	for (const r of smelting) {
		model.addRecipe({ category: "minecraft:smelting" }, [
			model.slot("in", 0, { i: r.in }),
			model.slot("out", 0, { i: r.out }),
		]);
	}

	for (const collector of Object.keys(
		NATURAL_FAMILIES,
	) as (keyof typeof NATURAL_FAMILIES)[])
		addNatural(model, collector, await read(server, collector));
	addOverclocks(
		model,
		await read(server, "gregtech-overclocks"),
		mapKey,
		findings,
	);

	// NEI pages: pages that draw a registry family are cross-check input only.
	const pages = await read(client, "nei-pages");
	const own = pages.filter(
		(p) =>
			p.gtMap === undefined &&
			REGISTRY_NEI_HANDLERS[p.handlerClass] === undefined,
	);
	const keys = neiCategoryKeys(own);
	const pageCategory = new Map<number, string>();
	/** Pages that draw a registry family: the family's category, and for a GT page its canonical map id. */
	const crossCheckPage = new Map<number, { category: string; map?: string }>();
	for (const p of pages) {
		if (p.gtMap !== undefined) {
			const category = mapKey(p.gtMap);
			crossCheckPage.set(p.index, {
				category,
				map: canonicalMapId(p.gtMap, release),
			});
			cross?.neiPage(category);
			continue;
		}
		const family = REGISTRY_NEI_HANDLERS[p.handlerClass];
		if (family !== undefined) crossCheckPage.set(p.index, { category: family });
	}
	own.forEach((p, i) => {
		const key = keys[i] as string;
		if (model.categories.has(key))
			model.collisions.categories.push(`${key}: two NEI pages`);
		model.category(key, {
			native:
				p.handlerId ??
				(p.overlay === undefined
					? p.handlerClass
					: `${p.handlerClass}/${p.overlay}`),
			source: "nei",
			family: "nei",
			modId: p.mod ?? null,
			handlerClass: p.handlerClass,
			grid: p.grid,
			readMode: p.read,
			truncated: p.truncated,
		});
		pageCategory.set(p.index, key);
		for (const m of p.machines) {
			const s = model.resolveStack({ ...m, n: 1 });
			model.addMachine(key, subjectRef(s.kind, s.key), false);
		}
	});
	const gridPages = new Set(own.filter((p) => p.grid).map((p) => p.index));
	const rotating = new Map(
		own.flatMap((p) => {
			const slots = ROTATING_EXAMPLES.get(p.handlerClass);
			return slots === undefined ? [] : [[p.index, slots] as const];
		}),
	);
	const merged = new Set(
		own.filter((p) => MERGED_OUTPUTS.has(p.handlerClass)).map((p) => p.index),
	);
	let rotatingSlots = 0;
	let orphanRecipes = 0;
	for (const recipe of await read(client, "nei-recipes")) {
		let r = recipe;
		const examples = rotating.get(r.page);
		if (examples !== undefined) {
			const kept = <T>(side: "in" | "out" | "other", slots: readonly T[]) => {
				const rest = slots.filter((_, i) => !examples.has(`${side}/${i}`));
				rotatingSlots += slots.length - rest.length;
				return rest;
			};
			r = {
				...r,
				in: kept("in", r.in),
				out: kept("out", r.out),
				other: kept("other", r.other),
			};
		}
		if (merged.has(r.page))
			r = { ...r, out: [...r.out, ...r.other], other: [] };
		const category = pageCategory.get(r.page);
		if (category === undefined) {
			const family = crossCheckPage.get(r.page);
			if (family === undefined) orphanRecipes++;
			else if (family.map === undefined) cross?.family(family.category, "nei");
			else cross?.neiRecipe(family.category, compared(family.map, r));
			continue;
		}
		const inputs = gridPages.has(r.page)
			? [
					...r.in.flatMap((s) =>
						s !== null && s.grid !== undefined
							? [model.slot("in", s.grid, s, null)]
							: [],
					),
					...model.sortedSlots(
						"in",
						r.in.map((s) => (s?.grid === undefined ? s : null)),
						{ first: 9 },
					),
				]
			: model.sortedSlots("in", r.in);
		model.addRecipe(
			{
				category,
				eut: r.eut,
				ticks: r.ticks,
				special: r.special,
				displayOnly: r.fake,
			},
			[
				...inputs,
				...model.sortedSlots("out", r.out),
				...model.sortedSlots("other", r.other),
			],
		);
	}
	addThaumcraft(model, await read(server, "thaumcraft"), findings);
	if (rotatingSlots > 0)
		out.notes.push(
			`nei-recipes: ${rotatingSlots} slots showing a rotating example left out`,
		);
	if (orphanRecipes > 0)
		out.notes.push(
			`nei-recipes: ${orphanRecipes} recipes name a page that nei-pages does not list`,
		);
	if (model.clampedEut > 0)
		out.notes.push(
			`${model.clampedEut} recipes with negative EU/t clamped to 0`,
		);
	out.crossCheck = cross?.result() ?? null;
	out.images = await collectImages(
		model,
		isInput(client) ? client.dir : null,
		await read(client, "icons"),
		await read(client, "fluid-icons"),
		findings,
	);

	// The static stage: the quest book, the guide and block textures (DESIGN §4).
	if (isStatic(statics)) {
		const take = <T>(id: string, result: CollectorRead<T>) => {
			if (result.invalid > 0) out.invalid[`static/${id}`] = result.invalid;
			out.errors.push(...result.errors);
			return result.records;
		};
		addQuestBook(
			model,
			take("quests", await readStaticCollector(statics, "quests")),
			take("questlines", await readQuestLines(statics)),
			findings,
		);
		addGuide(
			model,
			take("guide", await readStaticCollector(statics, "guide")),
			findings,
		);
		await collectTextures(
			out.images,
			model,
			statics.dir,
			take("textures", await readStaticCollector(statics, "textures")),
			findings,
		);
	}
	return out;
}
