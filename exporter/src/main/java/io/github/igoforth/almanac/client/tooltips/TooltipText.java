package io.github.igoforth.almanac.client.tooltips;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import io.github.igoforth.almanac.out.Json;

/**
 * The text of a tooltip as a player reads it, and the rules that turn what the game builds into the body of a
 * {@code TooltipRecord} ({@code packages/schema/src/raw/collectors.ts}). No game state is read here.
 * <ul>
 * <li>A line loses its colour and style codes, carriage returns and trailing whitespace, and a tab becomes a space.
 * Leading spaces stay, because indentation carries meaning.</li>
 * <li>The body is what sits under the name. The name line, the key-hint line, the mod-name line and blank lines at
 * either end are not part of it.</li>
 * <li>A view with a key held goes into the record only when it says something the plain view does not
 * ({@link #keyed}).</li>
 * </ul>
 */
final class TooltipText {

    /** Starts a formatting code; the font renderer draws neither it nor the character after it. */
    static final char SECTION_SIGN = '§';
    /** CodeChickenCore's {@code GuiDraw.TOOLTIP_HANDLER}: a line NEI draws through a handler, named by number. */
    static final String DRAWN_MARKER = "§x";
    /** The ChromaticTooltips place that holds the body; the header and footer hold the name, key hints and mod. */
    static final String BODY = "body";
    /** The ChromaticTooltips section of ore dictionary names: all its Ctrl view shows for an item that has any. */
    static final String ORE_NAMES = "oreDictionary";
    /** How a ChromaticTooltips divider reads. */
    static final String RULE = "---";

    private TooltipText() {}

    /**
     * A line as it reads: every formatting code (the section sign and the character after it, whatever that
     * character is, as the font renderer treats it) and carriage return removed, tabs turned into spaces, trailing
     * whitespace trimmed. {@code null} reads as an empty line.
     */
    static String plain(String raw) {
        if (raw == null) return "";
        StringBuilder text = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c == SECTION_SIGN) {
                i++;
            } else if (c != '\r') {
                text.append(c == '\t' ? ' ' : c);
            }
        }
        int end = text.length();
        while (end > 0 && Character.isWhitespace(text.charAt(end - 1))) end--;
        return text.substring(0, end);
    }

    /** Whether the line is NEI's reference to a drawn line (an item row, a recipe picture), which has no text. */
    static boolean drawn(String raw) {
        if (raw == null || raw.indexOf(DRAWN_MARKER) < 0) return false;
        String text = plain(raw);
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c < '0' || c > '9') return false;
        }
        return true;
    }

    /** How many lines under the name of a game-and-NEI list are drawn rather than written. */
    static int drawnLines(List<String> listed) {
        int drawn = 0;
        for (int i = 1; i < listed.size(); i++) {
            if (drawn(listed.get(i))) drawn++;
        }
        return drawn;
    }

    /** The lines without the blank ones at either end; blank lines only space a tooltip out. */
    static List<String> trimBlankEnds(List<String> lines) {
        int from = 0, to = lines.size();
        while (from < to && lines.get(from).isEmpty()) from++;
        while (to > from && lines.get(to - 1).isEmpty()) to--;
        return new ArrayList<String>(lines.subList(from, to));
    }

    /**
     * The body of a tooltip as the game and NEI list it, where ChromaticTooltips does not lay it out: the first
     * line is the name; drawn lines have no text; Waila's last line is the item's mod name
     * ({@code ModIdentification.nameFromStack}), dropped when it reads exactly {@code modName}.
     *
     * @param modName the name of the mod that registered the item, or {@code null} when it is not known
     */
    static List<String> listed(List<String> listed, String modName) {
        List<String> body = new ArrayList<String>();
        for (int i = 1; i < listed.size(); i++) {
            String raw = listed.get(i);
            if (!drawn(raw)) body.add(plain(raw));
        }
        body = trimBlankEnds(body);
        String mod = modName == null ? "" : plain(modName);
        if (!mod.isEmpty() && !body.isEmpty() && body.get(body.size() - 1).equals(mod)) {
            body = trimBlankEnds(body.subList(0, body.size() - 1));
        }
        return body;
    }

    /**
     * The body of a ChromaticTooltips layout: the lines of every section in its body place, in order.
     *
     * @param withoutOreNames leave out the ore dictionary section, as for the Ctrl view
     * @return the lines, or {@code null} when the ore dictionary names were all the body held, so that the view
     *         shows nothing of the item's own
     */
    static List<String> body(List<Section> sections, boolean withoutOreNames) {
        List<String> body = new ArrayList<String>();
        boolean oreNames = false;
        for (Section s : sections) {
            if (!BODY.equals(s.place)) continue;
            if (withoutOreNames && ORE_NAMES.equals(s.id)) {
                oreNames = true;
                continue;
            }
            body.addAll(s.lines);
        }
        body = trimBlankEnds(body);
        return oreNames && body.isEmpty() ? null : body;
    }

    /**
     * One row of components side by side as one line: the non-empty parts joined, with a space between two parts
     * only where neither side already has whitespace.
     */
    static String inline(List<String> parts) {
        StringBuilder line = new StringBuilder();
        for (String part : parts) {
            if (part.isEmpty()) continue;
            if (line.length() > 0 && !Character.isWhitespace(line.charAt(line.length() - 1))
                && !Character.isWhitespace(part.charAt(0))) {
                line.append(' ');
            }
            line.append(part);
        }
        return line.toString();
    }

    /**
     * Whether two bodies hold the same lines, in any order and apart from blank ones: the parts of a tooltip trade
     * places when a key is held, and that says nothing new.
     */
    static boolean sameLines(List<String> a, List<String> b) {
        List<String> x = withoutBlanks(a), y = withoutBlanks(b);
        Collections.sort(x);
        Collections.sort(y);
        return x.equals(y);
    }

    private static List<String> withoutBlanks(List<String> lines) {
        List<String> kept = new ArrayList<String>(lines.size());
        for (String line : lines) {
            if (!line.isEmpty()) kept.add(line);
        }
        return kept;
    }

    /**
     * The body read with a key held, when it belongs in the record: {@code null} when it was not read or holds the
     * same lines as the plain body ({@link #sameLines}). A key that empties a non-empty body is a difference, and
     * is kept as an empty view.
     */
    static List<String> keyed(List<String> withKey, List<String> plain) {
        if (withKey == null || sameLines(withKey, plain)) return null;
        return withKey;
    }

    /**
     * {@code {"item", "plain", "shift"?, "ctrl"?}}: the record of one stack, or {@code null} when the stack has no
     * tooltip body at all (an empty plain body and no keyed view that differs from it), which gets no record.
     */
    static Json.Obj record(Json.Obj item, List<String> plain, List<String> shift, List<String> ctrl) {
        List<String> withShift = keyed(shift, plain), withCtrl = keyed(ctrl, plain);
        if (plain.isEmpty() && withShift == null && withCtrl == null) return null;
        Json.Obj record = Json.obj().put("item", item).put("plain", array(plain));
        if (withShift != null) record.put("shift", array(withShift));
        if (withCtrl != null) record.put("ctrl", array(withCtrl));
        return record;
    }

    private static List<Object> array(List<String> lines) {
        List<Object> array = Json.arr();
        array.addAll(lines);
        return array;
    }
}
