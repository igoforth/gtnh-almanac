package io.github.igoforth.almanac.client.icons;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.HashSet;
import java.util.Set;

import org.junit.jupiter.api.Test;

class LayoutTest {

    @Test
    void theDefaultSizeIsAlusBatch() {
        Layout layout = new Layout(32);
        assertEquals(64, layout.columns);
        assertEquals(16, layout.rows);
        assertEquals(1024, layout.capacity);
        assertEquals(2048, layout.width);
        assertEquals(512, layout.half);
        assertEquals(1024, layout.height);
    }

    @Test
    void largeCellsStillFitOneRow() {
        Layout layout = new Layout(512);
        assertEquals(4, layout.capacity);
        assertEquals(2048, layout.width);
        assertEquals(1024, layout.height);
    }

    @Test
    void cellsFillTheBlackHalfFromTheTopWithoutOverlapping() {
        Layout layout = new Layout(48);
        assertEquals(layout.half - layout.size, layout.y(0));
        assertEquals(0, layout.x(0));
        Set<Long> corners = new HashSet<Long>();
        for (int k = 0; k < layout.capacity; k++) {
            int x = layout.x(k), y = layout.y(k);
            assertTrue(x >= 0 && x + layout.size <= layout.width, "cell " + k);
            assertTrue(y >= 0 && y + layout.size <= layout.half, "cell " + k);
            assertTrue(x % layout.size == 0 && y % layout.size == 0, "cell " + k);
            assertTrue(corners.add(Long.valueOf(((long) x << 32) | y)), "cell " + k);
        }
    }

    @Test
    void rejectsAnEmptyCell() {
        assertThrows(IllegalArgumentException.class, () -> new Layout(0));
    }
}
