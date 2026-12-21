import { crc32, deflateRawSync } from "node:zlib";
import yauzl from "yauzl";

const options = {
	lazyEntries: true,
	autoClose: false,
	validateEntrySizes: true,
};

/**
 * A zip opened for random access: every entry's name, and any entry's bytes on demand. The client pack is read
 * in place, and the jars and guide packs inside it are opened from memory.
 */
export class Zip {
	private readonly file: yauzl.ZipFile;
	private readonly entries: ReadonlyMap<string, yauzl.Entry>;
	/** Entry names in central-directory order, directories (`…/`) included. */
	readonly names: readonly string[];

	private constructor(
		file: yauzl.ZipFile,
		entries: ReadonlyMap<string, yauzl.Entry>,
		names: readonly string[],
	) {
		this.file = file;
		this.entries = entries;
		this.names = names;
	}

	private static async load(file: yauzl.ZipFile): Promise<Zip> {
		const entries = new Map<string, yauzl.Entry>();
		const names: string[] = [];
		for await (const entry of file.eachEntry()) {
			names.push(entry.fileName);
			// A name that repeats reads as its last entry, as Python's zipfile does.
			entries.set(entry.fileName, entry);
		}
		return new Zip(file, entries, names);
	}

	static async open(path: string): Promise<Zip> {
		return Zip.load(await yauzl.openPromise(path, options));
	}

	static async fromBuffer(buffer: Buffer): Promise<Zip> {
		return Zip.load(await yauzl.fromBufferPromise(buffer, options));
	}

	has(name: string): boolean {
		return this.entries.has(name);
	}

	async read(name: string): Promise<Buffer> {
		const entry = this.entries.get(name);
		if (entry === undefined) throw new Error(`no entry ${name}`);
		const stream = await this.file.openReadStreamPromise(entry);
		const chunks: Buffer[] = [];
		for await (const chunk of stream) chunks.push(chunk as Buffer);
		return Buffer.concat(chunks);
	}

	close(): void {
		this.file.close();
	}
}

/** One file of a zip being written: its name, bytes, and whether to DEFLATE it (STORED otherwise). */
export interface ZipEntry {
	name: string;
	data: Buffer;
	deflate?: boolean;
}

/**
 * A zip of the given entries, in the order given, with fixed timestamps, so equal entries give equal bytes.
 * No zip64: at most 65535 entries and 4 GiB.
 */
export function writeZip(entries: readonly ZipEntry[]): Buffer {
	if (entries.length > 0xffff)
		throw new RangeError(`${entries.length} entries need zip64`);
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;
	for (const { name, data, deflate = false } of entries) {
		const fileName = Buffer.from(name, "utf8");
		const body = deflate ? deflateRawSync(data) : data;
		const method = deflate ? 8 : 0;
		const crc = crc32(data);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(0x0800, 6); // UTF-8 names
		local.writeUInt16LE(method, 8);
		local.writeUInt16LE(0x21, 12); // 1980-01-01
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(body.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(fileName.length, 26);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4);
		central.writeUInt16LE(20, 6);
		central.writeUInt16LE(0x0800, 8);
		central.writeUInt16LE(method, 10);
		central.writeUInt16LE(0x21, 14);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(body.length, 20);
		central.writeUInt32LE(data.length, 24);
		central.writeUInt16LE(fileName.length, 28);
		central.writeUInt32LE(offset, 42);
		locals.push(local, fileName, body);
		centrals.push(central, fileName);
		offset += local.length + fileName.length + body.length;
	}
	const directory = Buffer.concat(centrals);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, directory, end]);
}
