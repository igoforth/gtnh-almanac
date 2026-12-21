#!/usr/bin/env node
// Consumer compatibility (gate G8): open a built data.sqlite the way the alu brain will, with Node's own
// node:sqlite and nothing else, and run the consumer views. CI runs this under Node 24 (DESIGN §13.1).
// The images.sqlite next to it, when there is one, gets the same treatment.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const APPLICATION_ID = 1196707400;
const SCHEMA_VERSIONS = new Set([1]);

const path = process.argv[2];
if (path === undefined) {
	console.error("usage: compat.mjs <data.sqlite>");
	process.exit(2);
}

const db = new DatabaseSync(path, { readOnly: true });
const failures = [];
const check = (name, ok, detail = "") => {
	if (!ok) failures.push(`${name}${detail === "" ? "" : `: ${detail}`}`);
};
const value = (sql) => Object.values(db.prepare(sql).get() ?? {})[0];

check(
	"application_id",
	value("PRAGMA application_id") === APPLICATION_ID,
	String(value("PRAGMA application_id")),
);
check(
	"user_version",
	SCHEMA_VERSIONS.has(value("PRAGMA user_version")),
	String(value("PRAGMA user_version")),
);
check("integrity_check", value("PRAGMA integrity_check") === "ok");

const items = db
	.prepare(
		"SELECT item, registry, meta, mod_id, in_nei, name_en FROM item_view ORDER BY item",
	)
	.all();
check("item_view has rows", items.length > 0);
const slots = db
	.prepare(
		"SELECT recipe, category, side, slot, kind, key, amount, consumed, chance FROM slot_view ORDER BY recipe, side, slot",
	)
	.all();
check("slot_view has rows", slots.length > 0);
// The query must run; hits need display names, which a server-only build does not have yet.
let search = [];
try {
	search = db
		.prepare("SELECT kind, key FROM search WHERE search MATCH ? LIMIT 5")
		.all("Iron");
} catch (error) {
	check("FTS5 trigram search", false, error.message);
}
const json = db
	.prepare(
		"SELECT count(*) AS n FROM recipes WHERE extra IS NOT NULL AND json_extract(extra, '$') IS NOT NULL",
	)
	.get();
check("JSON1", typeof json?.n === "number");
const release = db
	.prepare("SELECT value FROM dataset WHERE key = 'release'")
	.get()?.value;
check("dataset.release", typeof release === "string" && release.length > 0);
const described = {};
for (const table of [
	"tooltips",
	"structures",
	"carving_groups",
	"carving_members",
	"blocks",
]) {
	try {
		described[table] = value(`SELECT count(*) FROM ${table}`);
	} catch (error) {
		check(table, false, error.message);
	}
}
db.close();

let icons = "no images.sqlite";
const imagesPath = join(dirname(path), "images.sqlite");
if (existsSync(imagesPath)) {
	const images = new DatabaseSync(imagesPath, { readOnly: true });
	const pragma = (sql) => Object.values(images.prepare(sql).get() ?? {})[0];
	check(
		"images application_id",
		pragma("PRAGMA application_id") === APPLICATION_ID,
	);
	check(
		"images user_version",
		SCHEMA_VERSIONS.has(pragma("PRAGMA user_version")),
	);
	check("images integrity_check", pragma("PRAGMA integrity_check") === "ok");
	try {
		const rows = images
			.prepare(
				"SELECT i.kind, i.key, m.width, m.height, length(m.png) AS bytes FROM icons i JOIN images m ON m.sha256 = i.image ORDER BY i.kind, i.key",
			)
			.all();
		check(
			"icons resolve to PNGs",
			rows.every((r) => r.bytes > 0 && r.width > 0),
		);
		icons = `${rows.length} icons`;
	} catch (error) {
		check("icons", false, error.message);
	}
	images.close();
}

const label = `node ${process.versions.node}, sqlite ${process.versions.sqlite}`;
if (failures.length > 0) {
	console.error(`compat FAILED on ${label}:\n  ${failures.join("\n  ")}`);
	process.exit(1);
}
console.log(
	`compat ok on ${label}: release ${release}, ${items.length} items, ${slots.length} slots, ${search.length} search hits, ${Object.entries(
		described,
	)
		.map(([t, n]) => `${n} ${t}`)
		.join(", ")}; ${icons}`,
);
