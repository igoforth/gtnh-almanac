import { z } from "zod";

export const RAW_FORMAT = 1;
export const COLLECTOR_STATUSES = [
	"complete",
	"partial",
	"failed",
	"absent",
] as const;

export const RunCollector = z.strictObject({
	id: z.string().min(1),
	status: z.enum(COLLECTOR_STATUSES),
	rows: z.int().min(0),
	ms: z.int().min(0),
	notes: z.array(z.string()),
});
export type RunCollector = z.infer<typeof RunCollector>;

/** `run.json`, written by each side when its collectors finish (DESIGN §7). */
export const Run = z.strictObject({
	side: z.enum(["server", "client"]),
	format: z.literal(RAW_FORMAT),
	exporter: z.strictObject({
		tree: z.string().min(1),
		jarSha256: z.string().regex(/^[0-9a-f]{64}$/),
	}),
	java: z.string().min(1),
	lang: z.string().regex(/^[a-z]{2}_[A-Z]{2}$/),
	release: z.string().min(1),
	startedAt: z.iso.datetime({ offset: true }),
	finishedAt: z.iso.datetime({ offset: true }),
	status: z.enum(["ok", "failed"]),
	collectors: z.array(RunCollector),
});
export type Run = z.infer<typeof Run>;
