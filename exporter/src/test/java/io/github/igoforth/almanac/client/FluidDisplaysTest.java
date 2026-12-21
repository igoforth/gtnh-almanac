package io.github.igoforth.almanac.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.Arrays;
import java.util.ArrayList;

import org.junit.jupiter.api.Test;

import gregtech.common.items.ItemFluidDisplay;

class FluidDisplaysTest {

    /** A mod's own display item built on GregTech's. */
    static class TintedDisplay extends ItemFluidDisplay {}

    @Test
    void knowsNeisAndGregTechsDisplayItems() {
        assertEquals(
            Arrays.asList(
                "codechicken.nei.item.ItemFluidDisplay",
                "gregtech.common.items.ItemFluidDisplay",
                "gregtech.common.items.GT_FluidDisplayItem"),
            new ArrayList<String>(FluidDisplays.KNOWN.keySet()));
        assertEquals("NotEnoughItems", FluidDisplays.KNOWN.get("codechicken.nei.item.ItemFluidDisplay"));
        assertEquals("gregtech", FluidDisplays.KNOWN.get("gregtech.common.items.GT_FluidDisplayItem"));
    }

    @Test
    void recognisesADisplayClassAndItsSubclasses() {
        assertEquals("gregtech", FluidDisplays.knownOwner(ItemFluidDisplay.class));
        assertEquals("gregtech", FluidDisplays.knownOwner(TintedDisplay.class));
    }

    @Test
    void leavesOtherItemsAlone() {
        assertNull(FluidDisplays.knownOwner(Object.class));
        assertNull(FluidDisplays.knownOwner(String.class));
    }
}
