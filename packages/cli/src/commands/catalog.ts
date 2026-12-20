import { readCatalog, STATUSES, type Status } from "@gtnh-almanac/catalog";
import { formatTable } from "../table.ts";

export interface CatalogOptions {
	catalogDir: string;
	status?: Status[];
}

export async function runCatalog({
	catalogDir,
	status,
}: CatalogOptions): Promise<void> {
	const releases = (await readCatalog(catalogDir)).filter(
		(r) => status === undefined || status.includes(r.status),
	);
	const rows = releases.map((r) => [
		r.id,
		r.channel ?? "-",
		r.date,
		String(r.jdk),
		r.status,
		r.server.sha256 !== null && r.client.sha256 !== null ? "yes" : "no",
		r.reason ?? "",
	]);
	console.log(
		formatTable(
			["release", "channel", "date", "jdk", "status", "mirrored", "reason"],
			rows,
		),
	);
}

export function parseStatuses(value: string): Status[] {
	const statuses = value.split(",").map((s) => s.trim());
	const unknown = statuses.filter(
		(s) => !(STATUSES as readonly string[]).includes(s),
	);
	if (unknown.length > 0)
		throw new Error(
			`unknown status ${unknown.join(", ")}; expected ${STATUSES.join(", ")}`,
		);
	return statuses as Status[];
}
