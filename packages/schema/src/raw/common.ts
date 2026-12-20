import { z } from "zod";
import { NbtCompound } from "../nbt.ts";

/** In 1/10000. */
export const Chance = z.int().min(0).max(10000);

/** `{"r": registry, "m": meta, "n": count, "nbt"?: typed NBT}` (DESIGN §7). */
export const StackForm = z.strictObject({
	r: z.string().min(1),
	m: z.int().min(0).max(32767),
	n: z.int().min(0),
	nbt: NbtCompound.optional(),
});
export type StackForm = z.infer<typeof StackForm>;

/** `{"f": fluid name, "l": litres}`. */
export const FluidForm = z.strictObject({
	f: z.string().min(1),
	l: z.int().min(0),
});
export type FluidForm = z.infer<typeof FluidForm>;

/** An alternative list: `{"any": [...], "ore"?: name, "n": count}`. `ore` is set when the game took the list from the ore dictionary. */
export const AltForm = z.strictObject({
	any: z.array(z.union([StackForm, FluidForm])).min(1),
	ore: z.string().min(1).optional(),
	n: z.int().min(0),
});
export type AltForm = z.infer<typeof AltForm>;

export const Ingredient = z.union([StackForm, FluidForm, AltForm]);
export type Ingredient = z.infer<typeof Ingredient>;

/** One recipe slot: what goes in it and how. */
export const Slot = z.strictObject({
	i: Ingredient,
	/** Inputs: chance to be consumed. Outputs: chance to appear. Absent means always. */
	chance: Chance.optional(),
	/** `false` for a non-consumed input (circuit, mold, shape). */
	consumed: z.boolean().optional(),
	/** NEI grid pages: the grid index 0–8. */
	grid: z.int().min(0).max(8).optional(),
});
export type Slot = z.infer<typeof Slot>;

/** A slot array in the game's order; `null` marks an empty position, which keeps the positions after it. */
export const Slots = z.array(Slot.nullable());

export const Extra = z.record(
	z.string(),
	z.union([z.int(), z.string(), z.boolean()]),
);
