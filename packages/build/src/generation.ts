import { canonicalJson, type raw, subjectRef } from "@gtnh-almanac/schema";
import type { Findings } from "./findings.ts";
import type { Model } from "./model.ts";

type VeinRecord = raw.RawRecord<"gregtech-veins">;
type Of<T extends VeinRecord["type"]> = Extract<VeinRecord, { type: T }>;

/** GregTech's ore generation as written to the M8 tables; item and fluid fields are subject refs. */
export interface Generation {
	dimensions: Map<string, Of<"dimension">>;
	veins: Map<string, Of<"vein">>;
	/** `<vein>\0<role>` → the ore's subject ref. */
	veinOres: Map<string, string>;
	smallOres: Map<string, Of<"small">>;
	/** Small ore → the refs of its possible drops. */
	drops: Map<string, Set<string>>;
	/** `<dim>\0<fluid ref>` → deposit. */
	fluids: Map<string, { ref: string; deposit: Of<"fluid"> }>;
}

export const emptyGeneration = (): Generation => ({
	dimensions: new Map(),
	veins: new Map(),
	veinOres: new Map(),
	smallOres: new Map(),
	drops: new Map(),
	fluids: new Map(),
});

/** Ore veins, small ores and underground fluids (DESIGN §5.3), each keyed by its name (DESIGN §6.5). */
export function addGeneration(
	model: Model,
	records: readonly VeinRecord[],
	findings: Findings,
): void {
	const g = model.generation;
	let repeated = 0;
	/** Keeps the smallest of several records under one key, so record order cannot change the result. */
	const keep = <T>(map: Map<string, T>, key: string, value: T) => {
		const existing = map.get(key);
		if (existing !== undefined) repeated++;
		if (
			existing === undefined ||
			canonicalJson(value as never) < canonicalJson(existing as never)
		)
			map.set(key, value);
	};
	for (const r of records) {
		if (r.type === "dimension") keep(g.dimensions, r.dim, r);
		else if (r.type === "vein") keep(g.veins, r.vein, r);
		else if (r.type === "small") keep(g.smallOres, r.small, r);
		else {
			const ref = model.subject("fluid", r.fluid);
			keep(g.fluids, `${r.dim}\u0000${ref}`, { ref, deposit: r });
		}
	}
	const refOf = (stack: raw.StackForm) => {
		const s = model.resolveStack(stack);
		return subjectRef(s.kind, s.key);
	};
	for (const [vein, v] of g.veins)
		for (const o of v.ores)
			if (o.ore !== undefined)
				g.veinOres.set(`${vein}\u0000${o.role}`, refOf(o.ore));
	for (const [small, s] of g.smallOres)
		g.drops.set(small, new Set(s.drops.map(refOf)));
	for (const [key, { deposit }] of g.fluids)
		if (!g.dimensions.has(deposit.dim)) {
			findings.reject(
				"server/gregtech-veins",
				`gregtech-veins: ${deposit.fluid} lies in ${deposit.dim}, which has no dimension record`,
			);
			g.fluids.delete(key);
		}
	if (repeated > 0)
		findings.note(
			`gregtech-veins: ${repeated} records repeat a name; the smallest is kept`,
		);
}
