import { buildRelease } from "@gtnh-almanac/build";

export interface BuildCommandOptions {
	out: string;
}

export async function runBuild(
	rawDir: string,
	{ out }: BuildCommandOptions,
): Promise<void> {
	const report = await buildRelease({ rawDir, outDir: out });
	const { counts } = report;
	console.log(
		`${report.release}: content ${report.contentHash.slice(0, 16)}, ${(report.bytes / 1e6).toFixed(1)} MB`,
	);
	console.log(
		`  ${counts.items} items (${counts.itemsInNei} in NEI), ${counts.recipes} recipes (+${counts.duplicates} duplicates) in ${Object.keys(counts.categories).length} categories, ${counts.slots} slots, ${counts.names} names`,
	);
	for (const [collector, n] of Object.entries(report.invalid))
		console.log(`  invalid rows: ${collector} ${n}`);
	for (const line of report.errors) console.log(`  ${line}`);
	for (const c of [
		...report.collisions.recipes,
		...report.collisions.categories,
	])
		console.log(`  collision: ${c}`);
	for (const line of report.integrity) console.log(`  integrity: ${line}`);
	for (const note of report.notes) console.log(`  note: ${note}`);
	console.log(`wrote ${out}/data.sqlite, keys.jsonl.zst, report.json`);
}
