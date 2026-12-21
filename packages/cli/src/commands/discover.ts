import {
	DAILY_ID,
	dailyRelease,
	discover,
	fetchLatestDaily,
	loadUpstream,
	RELEASES_FILE,
	readCatalog,
	readOverrides,
	STATUSES,
	withDaily,
	writeCatalog,
} from "@gtnh-almanac/catalog";

export interface DiscoverOptions {
	from?: string;
	catalogDir: string;
	/** Resolve the newest GTNH-Daily-Builds release into the rolling `daily` entry, instead of reading versions.json. */
	daily?: boolean;
}

export async function runDiscover({
	from,
	catalogDir,
	daily,
}: DiscoverOptions): Promise<void> {
	if (daily === true) return discoverDaily(catalogDir, from);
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

/** The rolling `daily` entry from upstream's newest daily release (DESIGN §13.5); `from` reads the release JSON from a file. */
async function discoverDaily(
	catalogDir: string,
	from: string | undefined,
): Promise<void> {
	const existing = await readCatalog(catalogDir);
	const recorded = existing.find((r) => r.id === DAILY_ID);
	const upstream =
		from === undefined ? await fetchLatestDaily() : await loadUpstream(from);
	const entry = dailyRelease(upstream, recorded);
	const written = await writeCatalog(catalogDir, withDaily(existing, entry));
	console.log(
		recorded?.label === entry.label
			? `daily: ${entry.label}, unchanged`
			: `daily: ${recorded?.label ?? "none"} -> ${entry.label} (jdk ${entry.jdk})`,
	);
	console.log(
		written
			? `wrote ${catalogDir}/${RELEASES_FILE}`
			: `${catalogDir}/${RELEASES_FILE} unchanged`,
	);
}
