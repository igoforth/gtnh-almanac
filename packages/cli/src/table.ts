/** Left-aligned columns separated by two spaces, with a header row. */
export function formatTable(
	header: readonly string[],
	rows: readonly (readonly string[])[],
): string {
	const widths = header.map((h, i) =>
		Math.max(h.length, ...rows.map((row) => (row[i] ?? "").length)),
	);
	const line = (cells: readonly string[]) =>
		cells
			.map((cell, i) => cell.padEnd(widths[i] ?? 0))
			.join("  ")
			.trimEnd();
	return [line(header), ...rows.map(line)].join("\n");
}
