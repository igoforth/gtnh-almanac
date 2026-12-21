import {
	closeSync,
	mkdirSync,
	openSync,
	renameSync,
	statSync,
	writeSync,
} from "node:fs";
import { dirname, join } from "node:path";

/** What one written file holds: its path inside the output directory, its size, and its rows. */
export interface WrittenFile {
	file: string;
	bytes: number;
	/** Lines of a `.jsonl`, entries of a `.json` list, cells of an image. */
	rows: number;
}

/** A file the emitter left out, and why (DESIGN §16: never an empty placeholder). */
export interface SkippedFile {
	file: string;
	reason: string;
}

const FLUSH_AT = 1 << 20;

/**
 * Writes a file through `<file>.part` and renames it into place when closed, so a reader never sees half a file
 * (alu's rule, PACKDATA "All files are UTF-8 with `\n` line endings…").
 */
export class AtomicFile {
	readonly path: string;
	private readonly part: string;
	private fd: number;
	private chunks: string[] = [];
	private pending = 0;
	private written = 0;

	constructor(path: string) {
		this.path = path;
		this.part = `${path}.part`;
		mkdirSync(dirname(path), { recursive: true });
		this.fd = openSync(this.part, "w");
	}

	write(text: string): void {
		this.chunks.push(text);
		this.pending += text.length;
		if (this.pending >= FLUSH_AT) this.flush();
	}

	writeBytes(bytes: Uint8Array): void {
		this.flush();
		writeSync(this.fd, bytes);
		this.written += bytes.length;
	}

	private flush(): void {
		if (this.chunks.length === 0) return;
		const bytes = Buffer.from(this.chunks.join(""), "utf8");
		writeSync(this.fd, bytes);
		this.written += bytes.length;
		this.chunks = [];
		this.pending = 0;
	}

	/** Flushes, closes and renames into place; returns the size in bytes. */
	close(): number {
		this.flush();
		closeSync(this.fd);
		this.fd = -1;
		renameSync(this.part, this.path);
		return this.written;
	}
}

/** One JSON value per line. */
export class JsonLines {
	private readonly file: AtomicFile;
	private readonly name: string;
	rows = 0;

	constructor(outDir: string, name: string) {
		this.name = name;
		this.file = new AtomicFile(join(outDir, name));
	}

	add(value: unknown): void {
		this.file.write(`${JSON.stringify(value)}\n`);
		this.rows++;
	}

	close(): WrittenFile {
		return { file: this.name, bytes: this.file.close(), rows: this.rows };
	}
}

/** A whole JSON document on one line plus `\n`, as alu's exporter writes its `.json` files. */
export function writeJson(
	outDir: string,
	name: string,
	value: unknown,
	rows: number,
): WrittenFile {
	const file = new AtomicFile(join(outDir, name));
	file.write(`${JSON.stringify(value)}\n`);
	return { file: name, bytes: file.close(), rows };
}

export function writeBytes(
	outDir: string,
	name: string,
	bytes: Uint8Array,
	rows: number,
): WrittenFile {
	const file = new AtomicFile(join(outDir, name));
	file.writeBytes(bytes);
	return { file: name, bytes: file.close(), rows };
}

export function fileExists(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}
