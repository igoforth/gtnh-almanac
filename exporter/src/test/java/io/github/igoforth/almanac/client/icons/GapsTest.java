package io.github.igoforth.almanac.client.icons;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.Arrays;

import org.junit.jupiter.api.Test;

class GapsTest {

    /** The game's missing-texture colours ({@code TextureUtil.missingTextureData}). */
    static final int MAGENTA = 0xFFF800F8;
    static final int BLACK = 0xFF000000;

    static int[] fill(int size, int argb) {
        int[] pixels = new int[size * size];
        Arrays.fill(pixels, argb);
        return pixels;
    }

    /** The missing texture as a flat item draws it into a cell: magenta top-left and bottom-right. */
    static int[] checker(int size, int magenta, int black) {
        int[] pixels = new int[size * size];
        for (int y = 0; y < size; y++) {
            for (int x = 0; x < size; x++) {
                pixels[y * size + x] = (x < size / 2) == (y < size / 2) ? magenta : black;
            }
        }
        return pixels;
    }

    @Test
    void aRenderWithNothingVisibleIsBlank() {
        assertEquals(Gaps.BLANK, Gaps.classify(new int[32 * 32], 32));
        // Colour without alpha is still nothing.
        assertEquals(Gaps.BLANK, Gaps.classify(fill(32, 0x00FF00FF), 32));
    }

    @Test
    void theFlatMissingTextureIsACheckerboard() {
        assertEquals(Gaps.CHECKERBOARD, Gaps.classify(checker(32, MAGENTA, BLACK), 32));
    }

    @Test
    void aMirroredCheckerboardIsACheckerboard() {
        assertEquals(Gaps.CHECKERBOARD, Gaps.classify(checker(32, BLACK, MAGENTA), 32));
    }

    @Test
    void aShadedCheckerboardIsACheckerboard() {
        assertEquals(Gaps.CHECKERBOARD, Gaps.classify(checker(32, 0xFF950095, BLACK), 32));
    }

    @Test
    void aCheckerboardSmallerThanTheCellIsFoundWhereItIs() {
        int[] cell = new int[32 * 32];
        int[] small = checker(16, MAGENTA, BLACK);
        for (int y = 0; y < 16; y++) System.arraycopy(small, y * 16, cell, (y + 5) * 32 + 9, 16);
        assertEquals(Gaps.CHECKERBOARD, Gaps.classify(cell, 32));
    }

    @Test
    void theMissingTextureInAnotherArrangementIsMagenta() {
        // A block with the missing texture on its faces: magenta and black, but not in four quadrants.
        int[] stripes = new int[32 * 32];
        for (int y = 0; y < 32; y++) Arrays.fill(stripes, y * 32, y * 32 + 32, (y / 4) % 2 == 0 ? MAGENTA : 0xFF000000);
        assertEquals(Gaps.MAGENTA, Gaps.classify(stripes, 32));
    }

    @Test
    void aGreyscaleTextureTintedMagentaIsAnIcon() {
        // GregTech's magenta dye fluids: every pixel (v, 0, v), no black half.
        int[] tinted = new int[32 * 32];
        for (int i = 0; i < tinted.length; i++) {
            int v = 120 + (i * 7) % 120;
            tinted[i] = 0xFF000000 | (v << 16) | v;
        }
        assertNull(Gaps.classify(tinted, 32));
    }

    @Test
    void anOrdinaryIconIsAnIcon() {
        int[] icon = new int[32 * 32];
        for (int y = 4; y < 28; y++) {
            for (int x = 4; x < 28; x++) icon[y * 32 + x] = 0xFF000000 | ((x * 8) << 16) | ((y * 8) << 8) | 64;
        }
        assertNull(Gaps.classify(icon, 32));
    }

    @Test
    void aSmallMissingPatchDoesNotMakeAGap() {
        int[] icon = fill(32, 0xFF7A5C3E);
        for (int y = 0; y < 8; y++) {
            for (int x = 0; x < 8; x++) icon[y * 32 + x] = (x < 4) == (y < 4) ? MAGENTA : BLACK;
        }
        assertNull(Gaps.classify(icon, 32));
    }

    @Test
    void translucentMagentaAndBlackAreNotTheMissingTexture() {
        assertNull(Gaps.classify(checker(32, 0x64F800F8, 0x64000000), 32));
    }

    @Test
    void rejectsAWrongPixelCount() {
        assertThrows(IllegalArgumentException.class, () -> Gaps.classify(new int[10], 32));
    }
}
