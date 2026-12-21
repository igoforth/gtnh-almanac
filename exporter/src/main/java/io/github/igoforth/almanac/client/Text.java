package io.github.igoforth.almanac.client;

import net.minecraft.util.EnumChatFormatting;

/** Text as a player reads it: formatting codes removed, one line. */
public final class Text {

    private Text() {}

    /** {@code s} without its formatting codes, newlines turned into spaces, trimmed; "" for {@code null}. */
    public static String plain(String s) {
        if (s == null) return "";
        String stripped = EnumChatFormatting.getTextWithoutFormattingCodes(s);
        return (stripped == null ? s : stripped).replace('\n', ' ').trim();
    }

    /** The registry name's domain, the part before {@code ':'}, or {@code null} when it has none. */
    public static String domain(String registryName) {
        int colon = registryName == null ? -1 : registryName.indexOf(':');
        return colon > 0 ? registryName.substring(0, colon) : null;
    }
}
