package io.github.igoforth.almanac.client.tooltips;

import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

import net.minecraft.item.ItemStack;

import io.github.igoforth.almanac.reflect.Reflect;

/**
 * ChromaticTooltips, reached by name: builds the tooltip of a stack as the mod lays it out with the keys that are
 * held right now, and reads the text back out of its components. Ported from alu's {@code TooltipExport.Layout}.
 * <p>
 * The mod builds a tooltip from enrichers. Each enricher makes one section, placed in the header (name, key hints),
 * the body or the footer (mod name), and the mod decides which body sections show with which key held.
 * {@code chromatictooltipscompat} adds NEI's handler lines to the body's {@code contextInfo} section, asking the
 * open screen and the mouse position that {@link Hover} sets up. Every member read here exists in
 * chromatictooltips 1.0.39-GTNH with chromatictooltipscompat 1.0.46-GTNH, the pair in GTNH 2.9.3 (checked
 * 2026-12-20).
 * <p>
 * Client thread only.
 */
final class Layout {

    static final String MOD_ID = "chromatictooltips";
    static final String COMPAT_MOD_ID = "chromatictooltipscompat";
    /** The class whose presence means the mod is installed; linking the rest decides whether it is the expected API. */
    static final String HANDLER = "com.slprime.chromatictooltips.TooltipHandler";
    /** How {@link #sections} counts NEI's drawn lines that reach it as text. */
    static final String NEI_DRAWN = "NEI line handler";

    private static final String PKG = "com.slprime.chromatictooltips.";
    /** The stats shown as a row of icons; each stat also has a line of text, which is read instead. */
    private static final String STAT_ICONS = "stats:icons";

    private final Method ofItem, createContext, getSections, getTarget, getSectionId, getComponents;
    private final Method textLines, dynamicHandler, enchantTitle, enchantHint, attributeModifiers, statHasIcon,
        statText;
    private final Constructor<?> newRequest, newLines;
    private final Class<?> section, text, dynamic, enchant, inline, attribute, dividerText, divider, paragraph, space,
        modifier;
    private final Field inlineRows, attributeTitle, dividerTitle;

    /**
     * Links every member this reads.
     *
     * @throws ReflectiveOperationException naming the missing class or member when the installed mod is not the API
     *                                      this was written against
     * @throws IllegalStateException        from {@link Reflect#field} for a missing field
     */
    Layout() throws ReflectiveOperationException {
        Class<?> target = Class.forName(PKG + "api.TooltipTarget");
        Class<?> request = Class.forName(PKG + "api.TooltipRequest");
        Class<?> lines = Class.forName(PKG + "api.TooltipLines");
        Class<?> context = Class.forName(PKG + "api.TooltipContext");
        ofItem = target.getMethod("ofItem", ItemStack.class);
        newLines = lines.getConstructor(List.class);
        newRequest = request.getConstructor(String.class, target, lines, java.awt.Point.class);
        createContext = Class.forName(HANDLER).getMethod("createTooltipContext", request, context);
        getSections = context.getMethod("getSections");
        getTarget = context.getMethod("getTarget");
        section = Class.forName(PKG + "component.SectionComponent");
        getSectionId = section.getMethod("getSectionId");
        getComponents = section.getMethod("getComponents");
        text = Class.forName(PKG + "component.TextComponent");
        textLines = text.getMethod("getLines");
        // The mod's own spelling.
        dynamic = Class.forName(PKG + "component.DyncamicTextComponent");
        dynamicHandler = dynamic.getMethod("getHandler");
        enchant = Class.forName(PKG + "component.EnchantmentComponent");
        enchantTitle = enchant.getMethod("getTitle");
        enchantHint = enchant.getMethod("getHint");
        inline = Class.forName(PKG + "component.InlineComponent");
        inlineRows = Reflect.field(inline, "lines");
        attribute = Class.forName(PKG + "component.ItemAttributeComponent");
        attributeTitle = Reflect.field(attribute, "title");
        dividerText = Class.forName(PKG + "component.DividerTextComponent");
        dividerTitle = Reflect.field(dividerText, "text");
        divider = Class.forName(PKG + "component.DividerComponent");
        paragraph = Class.forName(PKG + "component.ParagraphComponent");
        space = Class.forName(PKG + "component.SpaceComponent");
        modifier = Class.forName(PKG + "component.KeyboardModifierComponent");
        attributeModifiers = Class.forName(PKG + "enricher.ItemStatsEnricher").getMethod("getAttributeModifiers",
            target);
        Class<?> stat = Class.forName(PKG + "api.ItemStats");
        statHasIcon = stat.getMethod("hasIcon");
        statText = stat.getMethod("getTextLine");
    }

    /**
     * The tooltip of {@code stack} as it is with the keys held now, section by section and top to bottom. The request
     * carries no lines of its own, as for an item hovered in a container: the enrichers and the compat mod's NEI
     * handler supply them all.
     *
     * @param drawn counts, by component class, the parts that are drawn and have no text
     */
    List<Section> sections(ItemStack stack, Map<String, Integer> drawn) throws ReflectiveOperationException {
        Object request = newRequest.newInstance(null, ofItem.invoke(null, stack),
            newLines.newInstance(new ArrayList<Object>()), null);
        Object context = createContext.invoke(null, request, null);
        List<Section> out = new ArrayList<Section>();
        for (Object place : (List<?>) getSections.invoke(context)) {
            String where = (String) getSectionId.invoke(place);
            Section loose = null;
            for (Object part : (List<?>) getComponents.invoke(place)) {
                if (!section.isInstance(part)) {
                    // Added after the sections were made, by a listener of the mod's own event.
                    if (loose == null) out.add(loose = new Section(where, ""));
                    read(part, loose.lines, drawn);
                    continue;
                }
                loose = null;
                Section s = new Section(where, (String) getSectionId.invoke(part));
                if (STAT_ICONS.equals(s.id)) {
                    for (Object stat : (List<?>) attributeModifiers.invoke(null, getTarget.invoke(context))) {
                        if (!((Boolean) statHasIcon.invoke(stat)).booleanValue()) continue;
                        String line = (String) statText.invoke(stat);
                        if (line != null) s.lines.add(TooltipText.plain(line));
                    }
                } else {
                    read(part, s.lines, drawn);
                }
                if (!s.lines.isEmpty()) out.add(s);
            }
        }
        return out;
    }

    private void read(Object c, List<String> out, Map<String, Integer> drawn) throws ReflectiveOperationException {
        if (c == null) return;
        if (section.isInstance(c)) {
            for (Object part : (List<?>) getComponents.invoke(c)) read(part, out, drawn);
        } else if (text.isInstance(c)) {
            for (Object line : (List<?>) textLines.invoke(c)) {
                String raw = (String) line;
                if (TooltipText.drawn(raw)) {
                    // NEI's reference to a drawn line, left as text where the compat mod had no handler for it.
                    count(drawn, NEI_DRAWN);
                } else {
                    out.add(TooltipText.plain(raw));
                }
            }
        } else if (dynamic.isInstance(c)) {
            Object now = ((Supplier<?>) dynamicHandler.invoke(c)).get();
            if (now != null) {
                for (String line : String.valueOf(now).split("\n")) out.add(TooltipText.plain(line));
            }
        } else if (enchant.isInstance(c)) {
            out.add(TooltipText.plain((String) enchantTitle.invoke(c)));
            Object hint = enchantHint.invoke(c);
            if (hint != null) {
                for (Object line : (List<?>) hint) out.add(TooltipText.plain((String) line));
            }
        } else if (inline.isInstance(c)) {
            // Components side by side: one line per row.
            for (Object row : (List<?>) Reflect.get(inlineRows, c)) {
                List<String> parts = new ArrayList<String>();
                for (Object part : (List<?>) row) read(part, parts, drawn);
                String line = TooltipText.inline(parts);
                if (!line.isEmpty()) out.add(line);
            }
        } else if (attribute.isInstance(c)) {
            out.add(TooltipText.plain((String) Reflect.get(attributeTitle, c)));
        } else if (dividerText.isInstance(c)) {
            out.add(TooltipText.plain((String) Reflect.get(dividerTitle, c)));
        } else if (divider.isInstance(c)) {
            out.add(TooltipText.RULE);
        } else if (paragraph.isInstance(c)) {
            out.add("");
        } else if (space.isInstance(c) || modifier.isInstance(c)) {
            // Room between lines; or the key-hint line, which the record leaves out wherever it is placed.
        } else {
            // Drawn, not written: an item row, a recipe, a bar, an aspect.
            count(drawn, c.getClass().getSimpleName());
        }
    }

    static void count(Map<String, Integer> counts, String key) {
        Integer n = counts.get(key);
        counts.put(key, Integer.valueOf(n == null ? 1 : n.intValue() + 1));
    }
}
