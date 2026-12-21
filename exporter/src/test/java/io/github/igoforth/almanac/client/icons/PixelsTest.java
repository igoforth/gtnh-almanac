package io.github.igoforth.almanac.client.icons;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class PixelsTest {

    @Test
    void anOpaqueTopHidesTheBase() {
        assertEquals(0xFF112233, Pixels.over(0xFF445566, 0xFF112233));
    }

    @Test
    void aTransparentTopShowsTheBase() {
        assertEquals(0xFF445566, Pixels.over(0xFF445566, 0));
        assertEquals(0, Pixels.over(0, 0));
    }

    @Test
    void aHalfTransparentTopMixesWithTheBase() {
        // Red at alpha 128 over opaque blue.
        assertEquals(0xFF80007F, Pixels.over(0xFF0000FF, 0x80FF0000));
        // Over nothing, the top stays as it is.
        assertEquals(0x80FF0000, Pixels.over(0, 0x80FF0000));
    }

    @Test
    void overWorksPixelByPixel() {
        assertArrayEquals(new int[] {0xFF0000FF, 0xFFFF0000},
            Pixels.over(new int[] {0xFF0000FF, 0xFF0000FF}, new int[] {0, 0xFFFF0000}));
    }

    @Test
    void uncoveredIsTheShareOfTheBaseTheTopLeavesBare() {
        int[] base = {0xFF000000, 0xFF000000, 0xFF000000, 0xFF000000, 0};
        int[] top = {0xFFFFFFFF, 0, 0, 0, 0xFFFFFFFF};
        assertEquals(0.75, Pixels.uncovered(base, top), 1e-9);
        assertEquals(0.0, Pixels.uncovered(new int[5], top), 1e-9);
    }

    @Test
    void aMostlyGreyRenderLooksUntinted() {
        int[] grey = new int[100];
        for (int i = 0; i < 100; i++) grey[i] = 0xFF000000 | (i << 16) | (i << 8) | (i + 3);
        assertTrue(Pixels.looksUntinted(grey));
        for (int i = 0; i < 20; i++) grey[i] = 0xFFFF0000;
        assertFalse(Pixels.looksUntinted(grey));
        assertFalse(Pixels.looksUntinted(new int[10]));
    }

    @Test
    void onlyAHueIsChromatic() {
        assertFalse(Pixels.chromatic(0xFFFFFF));
        assertFalse(Pixels.chromatic(0x808080));
        assertFalse(Pixels.chromatic(0x8A8A80));
        assertTrue(Pixels.chromatic(0x8B8A80));
        assertTrue(Pixels.chromatic(0xFF0000));
    }

    @Test
    void tintMultipliesVisiblePixelsAndKeepsAlpha() {
        int[] tinted = Pixels.tint(new int[] {0xC8C8C8C8, 0}, 0xFF8000);
        assertEquals((0xC8 << 24) | (200 << 16) | (100 << 8), tinted[0]);
        assertEquals(0, tinted[1]);
    }
}
