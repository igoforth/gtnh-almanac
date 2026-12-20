import {
	discover,
	loadUpstream,
	RELEASES_FILE,
	readCatalog,
	readOverrides,
	STATUSES,
	writeCatalog,
} from "@gtnh-almanac/catalog";

export interface DiscoverOptions {
	from?: string;
	catalogDir: string;
}

export async function runDiscover({
	from,
	catalogDir,
}: DiscoverOptions): Promise<void> {
	const [upstream, overrides, existing] = await Promise.all([
		loadUpstream(from),
		readOverrides(catalogDir),
		readCatalog(catalogDir),
	]);
	const { releases, report } = discover({ upstream, overrides, existing });
	const written = await writeCatalog(catalogDir, releases);

	const counts = STATUSES.map(
		(status) =>
			`${releases.filter((r) => r.status === status).length} ${status}`,
	);
	console.log(`${releases.length} releases: ${counts.join(", ")}`);
	if (report.added.length > 0) console.log(`added: ${report.added.join(", ")}`);
	if (report.unlisted.length > 0)
		console.log(
			`no longer in versions.json (kept as recorded): ${report.unlisted.join(", ")}`,
		);
	for (const c of report.urlChanges)
		console.log(
			`url changed: ${c.id} ${c.side}\n  from ${c.from}\n  to   ${c.to}`,
		);
	for (const c of report.statusChanges)
		console.log(`status: ${c.id} ${c.from} -> ${c.to}`);
	if (report.unusedOverrides.length > 0) {
		console.log(
			`overrides that match no release: ${report.unusedOverrides.join(", ")}`,
		);
	}
	console.log(
		written
			? `wrote ${catalogDir}/${RELEASES_FILE}`
			: `${catalogDir}/${RELEASES_FILE} unchanged`,
	);
}
