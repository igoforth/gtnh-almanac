package io.github.igoforth.almanac.client.icons;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.nio.ByteBuffer;
import java.util.Random;

import javax.imageio.ImageIO;

import org.junit.jupiter.api.Test;

class PngTest {

    static int[] sample(int width, int height) {
        Random random = new Random(42);
        int[] argb = new int[width * height];
        for (int i = 0; i < argb.length; i++) {
            int a = random.nextInt(4) == 0 ? 0 : random.nextInt(4) == 0 ? 1 + random.nextInt(254) : 255;
            argb[i] = a == 0 ? 0 : (a << 24) | (random.nextInt() & 0xFFFFFF);
        }
        // A run of equal pixels and a gradient, so every filter has something to do.
        for (int x = 0; x < width; x++) {
            argb[x] = 0xFF204060;
            argb[width + x] = 0xFF000000 | (x * 255 / width) << 8;
        }
        return argb;
    }

    @Test
    void decodesToTheSamePixels() throws Exception {
        int width = 32, height = 24;
        int[] argb = sample(width, height);
        BufferedImage image = ImageIO.read(new ByteArrayInputStream(Png.encode(argb, width, height)));
        assertEquals(width, image.getWidth());
        assertEquals(height, image.getHeight());
        for (int y = 0; y < height; y++) {
            for (int x = 0; x < width; x++) {
                assertEquals(argb[y * width + x], image.getRGB(x, y), "pixel " + x + "," + y);
            }
        }
    }

    @Test
    void theSamePixelsGiveTheSameBytes() {
        int[] argb = sample(32, 32);
        assertArrayEquals(Png.encode(argb, 32, 32), Png.encode(argb.clone(), 32, 32));
    }

    @Test
    void writesAnRgbaHeader() {
        byte[] png = Png.encode(new int[16 * 8], 16, 8);
        assertArrayEquals(new byte[] {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'},
            java.util.Arrays.copyOf(png, 8));
        ByteBuffer header = ByteBuffer.wrap(png, 8, 25);
        assertEquals(13, header.getInt());
        assertEquals("IHDR", new String(png, 12, 4, java.nio.charset.StandardCharsets.US_ASCII));
        header.getInt();
        assertEquals(16, header.getInt());
        assertEquals(8, header.getInt());
        assertEquals(8, header.get());
        assertEquals(6, header.get());
    }

    @Test
    void rejectsAWrongPixelCount() {
        assertThrows(IllegalArgumentException.class, () -> Png.encode(new int[15], 4, 4));
    }
}
