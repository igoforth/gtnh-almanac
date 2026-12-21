package io.github.igoforth.almanac.client.icons;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.Arrays;

import org.junit.jupiter.api.Test;

class MatteTest {

    @Test
    void aPixelEqualOnBlackAndWhiteIsOpaque() {
        assertEquals(0xFF336699, Matte.pixel(0xFF336699, 0xFF336699));
        // The target's own alpha is ignored.
        assertEquals(0xFF336699, Matte.pixel(0x00336699, 0x12336699));
    }

    @Test
    void aPixelThatShowsTheBackgroundIsTransparent() {
        assertEquals(0, Matte.pixel(0xFF000000, 0xFFFFFFFF));
    }

    @Test
    void aHalfTransparentPixelGetsItsAlphaAndColourBack() {
        // (200, 100, 50) at alpha 0.5 drawn on black and on white.
        int black = 0xFF000000 | (100 << 16) | (50 << 8) | 25;
        int white = 0xFF000000 | (228 << 16) | (178 << 8) | 153;
        assertEquals((127 << 24) | (201 << 16) | (100 << 8) | 50, Matte.pixel(black, white));
    }

    @Test
    void aPixelDarkerOnWhiteThanOnBlackCountsAsOpaque() {
        assertEquals(0xFF808080, Matte.pixel(0xFF808080, 0xFF707070));
    }

    @Test
    void aCellIsReadFromBothHalvesWithRowsFromTheTop() {
        Layout layout = new Layout(32);
        int[] drawn = new int[layout.width * layout.height];
        Arrays.fill(drawn, 0, layout.width * layout.half, 0xFF000000);
        Arrays.fill(drawn, layout.width * layout.half, drawn.length, 0xFFFFFFFF);
        int k = 70;
        int x0 = layout.x(k), y0 = layout.y(k);
        // The cell's top-left pixel is opaque red; OpenGL rows count from the bottom.
        int topLeft = (y0 + layout.size - 1) * layout.width + x0;
        drawn[topLeft] = 0xFFFF0000;
        drawn[topLeft + layout.half * layout.width] = 0xFFFF0000;
        // Its bottom-right pixel is opaque green.
        int bottomRight = y0 * layout.width + x0 + layout.size - 1;
        drawn[bottomRight] = 0xFF00FF00;
        drawn[bottomRight + layout.half * layout.width] = 0xFF00FF00;

        int[] cell = Matte.cell(drawn, layout, k);
        assertEquals(32 * 32, cell.length);
        assertEquals(0xFFFF0000, cell[0]);
        assertEquals(0xFF00FF00, cell[32 * 32 - 1]);
        assertEquals(0, cell[1]);
        assertEquals(0, cell[32 * 31]);
        // The neighbouring cell is untouched by this one.
        int[] next = Matte.cell(drawn, layout, k + 1);
        for (int p : next) assertEquals(0, p);
    }
}
