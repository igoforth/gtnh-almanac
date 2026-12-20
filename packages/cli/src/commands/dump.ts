import { DatabaseSync } from "node:sqlite";
import { dumpLines } from "@gtnh-almanac/build";

export interface DumpOptions {
	table?: string;
}

/** The canonical JSONL view of a database (DESIGN §5.7); never published. */
export function runDump(path: string, { table }: DumpOptions): void {
	const db = new DatabaseSync(path, { readOnly: true });
	try {
		for (const line of dumpLines(db, table)) process.stdout.write(`${line}\n`);
	} finally {
		db.close();
	}
}
