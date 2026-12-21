package io.github.igoforth.almanac.client.tooltips;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import org.junit.jupiter.api.Test;

import io.github.igoforth.almanac.out.Json;

class TooltipTextTest {

    private static List<String> lines(String... lines) {
        return new ArrayList<String>(Arrays.asList(lines));
    }

    private static Json.Obj stone() {
        return Json.obj().put("r", "minecraft:stone").put("m", Integer.valueOf(0)).put("n", Integer.valueOf(1));
    }

    @Test
    void plainRemovesEveryFormattingCode() {
        assertEquals("Voltage: 32 (LV)", TooltipText.plain("§7Voltage: §e32§r (§aLV§r)"));
        // Codes the font renderer does not know are skipped all the same: NEI's line spacing, a mod's own marker.
        assertEquals("Capacity", TooltipText.plain("§hCapacity§!"));
        assertEquals("", TooltipText.plain("§"));
        assertEquals("", TooltipText.plain(null));
    }

    @Test
    void plainKeepsIndentationAndTrimsTheEnd() {
        assertEquals("   1 Steam Hatch: any casing", TooltipText.plain("   §61 Steam Hatch: §7any casing  §r "));
        assertEquals("a b", TooltipText.plain("a\tb\r"));
    }

    @Test
    void recognisesNeiDrawnLines() {
        assertTrue(TooltipText.drawn("§x12"));
        assertTrue(TooltipText.drawn("§7§x3"));
        assertFalse(TooltipText.drawn("§xItems"));
        assertFalse(TooltipText.drawn("12"));
        assertFalse(TooltipText.drawn(null));
        assertEquals(2, TooltipText.drawnLines(lines("§x0", "Name", "§x1", "§x2")));
    }

    @Test
    void trimsBlankLinesAtEitherEndOnly() {
        assertEquals(lines("a", "", "b"), TooltipText.trimBlankEnds(lines("", "a", "", "b", "", "")));
        assertEquals(lines(), TooltipText.trimBlankEnds(lines("", "")));
    }

    @Test
    void listedDropsTheNameDrawnLinesAndTheModLine() {
        List<String> listed = lines("§fIron Bars", "", "§7Blocks mobs§r", "§x4", "",
            "§9§oMinecraft");
        assertEquals(lines("Blocks mobs"), TooltipText.listed(listed, "Minecraft"));
    }

    @Test
    void listedKeepsTheModNameWhereItIsNotTheLastLine() {
        assertEquals(lines("GregTech", "Tier: LV"), TooltipText.listed(lines("Name", "GregTech", "Tier: LV"), "GregTech"));
        assertEquals(lines("GregTech"), TooltipText.listed(lines("Name", "GregTech"), null));
        assertEquals(lines(), TooltipText.listed(lines("Name"), "Minecraft"));
    }

    @Test
    void bodyTakesOnlyTheBodyPlace() {
        List<Section> sections = Arrays.asList(
            new Section("header", "title", lines("Iron Ingot")),
            new Section("header", "keyboard-modifier", lines("[Shift] [Ctrl]")),
            new Section("body", "itemInfo", lines("", "Smelted from iron ore")),
            new Section("body", "contextInfo", lines("Hold [G] to open the guide", "")),
            new Section("footer", "modInfo", lines("Minecraft")));
        assertEquals(lines("Smelted from iron ore", "Hold [G] to open the guide"), TooltipText.body(sections, false));
    }

    @Test
    void ctrlBodyLeavesOutOreNames() {
        List<Section> onlyOreNames = Arrays.asList(
            new Section("header", "title", lines("Iron Ingot")),
            new Section("body", "oreDictionary", lines("ingotIron")));
        assertNull(TooltipText.body(onlyOreNames, true));
        assertEquals(lines("ingotIron"), TooltipText.body(onlyOreNames, false));
        List<Section> withOwnLines = Arrays.asList(
            new Section("body", "oreDictionary", lines("ingotIron")),
            new Section("body", "itemInfo", lines("Capacity: 100")));
        assertEquals(lines("Capacity: 100"), TooltipText.body(withOwnLines, true));
        List<Section> noOreNames = Arrays.asList(new Section("body", "itemInfo", lines("Wand cap")));
        assertEquals(lines("Wand cap"), TooltipText.body(noOreNames, true));
        assertEquals(lines(), TooltipText.body(Collections.<Section>emptyList(), true));
    }

    @Test
    void inlineJoinsPartsWithOneSpace() {
        assertEquals("7 Attack Damage", TooltipText.inline(lines("7", "", "Attack Damage")));
        assertEquals("a b", TooltipText.inline(lines("a ", "b")));
        assertEquals("x y", TooltipText.inline(lines("x", " y")));
        assertEquals("", TooltipText.inline(lines("", "")));
    }

    @Test
    void sameLinesIgnoresOrderAndBlankLines() {
        assertTrue(TooltipText.sameLines(lines("a", "", "b"), lines("b", "a")));
        assertFalse(TooltipText.sameLines(lines("a", "a"), lines("a")));
        assertFalse(TooltipText.sameLines(lines("a"), lines("a", "b")));
    }

    @Test
    void keyedViewIsKeptOnlyWhenItDiffers() {
        assertNull(TooltipText.keyed(null, lines("a")));
        assertNull(TooltipText.keyed(lines("b", "a"), lines("a", "", "b")));
        assertEquals(lines("a", "Structure:"), TooltipText.keyed(lines("a", "Structure:"), lines("a")));
        // A key that empties the body changes what the player reads.
        assertEquals(lines(), TooltipText.keyed(lines(), lines("a")));
        assertNull(TooltipText.keyed(lines(""), lines()));
    }

    @Test
    void recordHoldsOnlyTheViewsThatDiffer() {
        assertEquals(
            "{\"item\":{\"r\":\"minecraft:stone\",\"m\":0,\"n\":1},\"plain\":[\"a\"],\"shift\":[\"a\",\"more\"]}",
            TooltipText.record(stone(), lines("a"), lines("a", "more"), lines("a")).toString());
        assertEquals("{\"item\":{\"r\":\"minecraft:stone\",\"m\":0,\"n\":1},\"plain\":[\"a\"],\"ctrl\":[\"wand\"]}",
            TooltipText.record(stone(), lines("a"), null, lines("wand")).toString());
    }

    @Test
    void recordKeepsAnEmptyPlainBodyWhenAKeyShowsLines() {
        assertEquals("{\"item\":{\"r\":\"minecraft:stone\",\"m\":0,\"n\":1},\"plain\":[],\"shift\":[\"1,000 L\"]}",
            TooltipText.record(stone(), lines(), lines("1,000 L"), lines()).toString());
    }

    @Test
    void noRecordWithoutAnyBody() {
        assertNull(TooltipText.record(stone(), lines(), lines(), lines()));
        assertNull(TooltipText.record(stone(), lines(), null, null));
        assertNull(TooltipText.record(stone(), lines(), lines(""), null));
    }
}
