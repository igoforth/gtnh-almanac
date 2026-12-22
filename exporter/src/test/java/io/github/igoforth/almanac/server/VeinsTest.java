package io.github.igoforth.almanac.server;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;

import io.github.igoforth.almanac.out.Forms;

class VeinsTest {

    @Test
    void readsHeightRanges() {
        assertArrayEquals(new int[] { 10, 60 }, Veins.heights("10-60"));
        assertArrayEquals(new int[] { 10, 60 }, Veins.heights("10-60*"));
        assertArrayEquals(new int[] { -5, 20 }, Veins.heights("-5-20"));
        assertThrows(Forms.Unrepresentable.class, () -> Veins.heights("everywhere"));
    }
}
