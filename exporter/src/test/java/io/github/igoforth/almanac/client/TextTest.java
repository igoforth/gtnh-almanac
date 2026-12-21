package io.github.igoforth.almanac.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import org.junit.jupiter.api.Test;

class TextTest {

    @Test
    void removesFormattingCodesAndJoinsLines() {
        assertEquals("Iron Ingot", Text.plain("§fIron §lIngot§r"));
        assertEquals("Tier 2 Voltage", Text.plain(" Tier 2\nVoltage "));
        assertEquals("", Text.plain(null));
    }

    @Test
    void takesTheRegistryDomain() {
        assertEquals("gregtech", Text.domain("gregtech:gt.metaitem.01"));
        assertEquals("IC2", Text.domain("IC2:itemPlates"));
        assertNull(Text.domain("noDomain"));
        assertNull(Text.domain(":empty"));
        assertNull(Text.domain(null));
    }
}
