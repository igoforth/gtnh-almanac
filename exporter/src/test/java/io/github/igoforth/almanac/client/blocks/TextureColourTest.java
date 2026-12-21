package io.github.igoforth.almanac.client.blocks;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.Arrays;

import org.junit.jupiter.api.Test;

class TextureColourTest {

    private static final int RED = 0xFFFF0000;
    private static final int CLEAR = 0x00000000;

    private static int[] filled(int width, int height, int argb) {
        int[] image = new int[width * height];
        Arrays.fill(image, argb);
        return image;
    }

    @Test
    void averagesAnOpaqueImage() {
        assertEquals(0x336699, TextureColour.average(filled(4, 4, 0xFF336699), 4, 4));
    }

    @Test
    void averagesEachChannelRoundingDown() {
        int[] image = { 0xFF010203, 0xFF020304 };
        // 1x2 image: only the first 1x1 square counts.
        assertEquals(0x010203, TextureColour.average(image, 1, 2));
        int[] square = { 0xFF000000, 0xFF010101, 0xFF000000, 0xFF000000 };
        assertEquals(0x000000, TextureColour.average(square, 2, 2));
        int[] mixed = { 0xFF0A0A0A, 0xFF0B0B0B, 0xFF0A0A0A, 0xFF0A0A0A };
        assertEquals(0x0A0A0A, TextureColour.average(mixed, 2, 2));
    }

    @Test
    void leavesOutPixelsBelowHalfAlpha() {
        int[] image = { RED, 0x7F00FF00, 0x80FF0000, RED };
        assertEquals(0xFF0000, TextureColour.average(image, 2, 2));
    }

    @Test
    void needsHalfOfTheSquareOpaque() {
        int[] half = { RED, RED, CLEAR, CLEAR };
        assertEquals(0xFF0000, TextureColour.average(half, 2, 2));
        int[] less = { RED, CLEAR, CLEAR, CLEAR };
        assertEquals(TextureColour.NONE, TextureColour.average(less, 2, 2));
        // 3x3: integer half is 4 of 9.
        int[] four = filled(3, 3, CLEAR);
        for (int i = 0; i < 4; i++) four[i] = RED;
        assertEquals(0xFF0000, TextureColour.average(four, 3, 3));
        four[3] = CLEAR;
        assertEquals(TextureColour.NONE, TextureColour.average(four, 3, 3));
    }

    @Test
    void readsOnlyTheFirstFrameOfAnAnimatedStrip() {
        int[] strip = filled(2, 4, 0xFF00FF00);
        Arrays.fill(strip, 0, 4, 0xFF0000FF);
        assertEquals(0x0000FF, TextureColour.average(strip, 2, 4));
    }

    @Test
    void readsTheLeftSquareOfAWideImage() {
        int[] wide = { 0xFF0000FF, 0xFFFFFFFF, 0xFFFFFFFF };
        assertEquals(0x0000FF, TextureColour.average(wide, 3, 1));
    }

    @Test
    void hasNoColourWhenEmptyOrClear() {
        assertEquals(TextureColour.NONE, TextureColour.average(new int[0], 0, 0));
        assertEquals(TextureColour.NONE, TextureColour.average(filled(2, 2, CLEAR), 2, 2));
    }

    @Test
    void refusesTooFewPixels() {
        assertThrows(IllegalArgumentException.class, () -> TextureColour.average(new int[3], 2, 2));
    }
}
