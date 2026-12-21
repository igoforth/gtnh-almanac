// Quest book text as plain text, ported from alu's make-packdata.py (`strip_codes`, `plain_name`, `plain_text`;
// PACKDATA.en.md, "How the text is cleaned up"). Whitespace is Python's, so the output matches alu's exactly.
// One difference by design: a link to another quest is kept as `[questlink]<quest id>[/questlink]` instead of
// alu's "“name”（任务 id）", so each consumer spells it in its own language.

/** The characters Python's `\s` and `str.strip()` count as whitespace. */
const SPACE =
	"\\t\\n\\v\\f\\r \\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const SPACES = new RegExp(`[${SPACE}]+`, "gu");
const LEADING = new RegExp(`^[${SPACE}]+`, "u");
const TRAILING = new RegExp(`[${SPACE}]+$`, "u");

const IMAGE = /\[img(?: [^\]\n]*)?\][\s\S]*?\[\/img\]/giu;
const QUEST_LINK = new RegExp(
	`\\[questlink\\][${SPACE}]*([A-Za-z0-9_\\-+/=]+)[${SPACE}]*\\[/questlink\\]`,
	"giu",
);
/** The tags the quest book itself understands; anything else in square brackets is ordinary text. */
const STYLE_TAG =
	/\[\/?(?:note|warn|quest|bold|url|questlink)(?: [0-9a-zA-Z]+=[^ \]]+)*\]/giu;
const HEX_COLOUR = /(?:&[a-z])?(?:&#[0-9A-Fa-f]{6})+/gu;
/** The game swallows whatever character follows a section sign. */
const SECTION = /§[^\n]?/gu;
/** Stands in for a resolved link while the text is cleaned; private-use characters no quest text holds. */
const HELD = /(\d+)/gu;

export const pyStrip = (s: string) =>
	s.replace(LEADING, "").replace(TRAILING, "");
const pyRstrip = (s: string) => s.replace(TRAILING, "");

/** Without the colour and style codes, which mean nothing outside the game. */
export function stripCodes(text: string): string {
	const plain = text.includes("&#")
		? text.replace(HEX_COLOUR, "").replaceAll("&r", "")
		: text;
	return plain.replace(SECTION, "");
}

/** A name as plain text: codes removed, whitespace runs as one space, trimmed. */
export function plainName(text: string): string {
	return pyStrip(stripCodes(text).replace(SPACES, " "));
}

/**
 * A description as plain text: images and the book's markup removed, links to other quests kept as
 * `[questlink]<id>[/questlink]` (`link` maps a base64 reference to a quest id of the book, or `null`, which
 * leaves the reference as written without its tags, as alu does), trailing blanks removed, runs of three or
 * more line breaks made one blank line.
 */
export function plainText(
	text: string,
	link: (encoded: string) => string | null,
): string {
	const held: string[] = [];
	let out = text
		.replaceAll("\r\n", "\n")
		.replaceAll("\r", "\n")
		.replaceAll("\t", " ")
		.replace(IMAGE, "")
		.replace(QUEST_LINK, (_, encoded: string) => {
			const id = link(encoded);
			if (id === null) return encoded;
			held.push(id);
			return `${held.length - 1}`;
		});
	out = stripCodes(out.replace(STYLE_TAG, ""));
	out = out.split("\n").map(pyRstrip).join("\n");
	out = pyStrip(out.replace(/\n{3,}/g, "\n\n"));
	return out.replace(
		HELD,
		(_, i: string) => `[questlink]${held[Number(i)]}[/questlink]`,
	);
}
