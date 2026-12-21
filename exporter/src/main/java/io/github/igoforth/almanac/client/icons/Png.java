package io.github.igoforth.almanac.client.icons;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.CRC32;
import java.util.zip.Deflater;

/**
 * A PNG encoder for icons: 8-bit RGBA, no interlace, no ancillary chunks. Written by hand rather than through
 * {@code javax.imageio}, whose writer picks filters and chunking by JDK version, because an icon's PNG bytes are its
 * identity ({@code <sha256>.png}, the {@code images} table): the bytes depend only on the pixels and on the JDK's
 * deflate at level 9. Each row takes the filter whose output has the smallest sum of absolute values, the usual
 * heuristic, with ties going to the lower filter type.
 */
final class Png {

    private static final byte[] SIGNATURE = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};
    private static final int BYTES_PER_PIXEL = 4;

    private Png() {}

    /** The PNG of {@code width × height} ARGB pixels (non-premultiplied), rows from the top. */
    static byte[] encode(int[] argb, int width, int height) {
        if (width <= 0 || height <= 0 || argb.length != width * height) {
            throw new IllegalArgumentException(argb.length + " pixels for a " + width + "x" + height + " image");
        }
        int stride = width * BYTES_PER_PIXEL;
        byte[] scanlines = new byte[height * (stride + 1)];
        byte[] previous = new byte[stride];
        byte[] current = new byte[stride];
        byte[][] filtered = new byte[5][stride];
        for (int y = 0; y < height; y++) {
            for (int x = 0; x < width; x++) {
                int p = argb[y * width + x];
                int i = x * BYTES_PER_PIXEL;
                current[i] = (byte) (p >> 16);
                current[i + 1] = (byte) (p >> 8);
                current[i + 2] = (byte) p;
                current[i + 3] = (byte) (p >>> 24);
            }
            int best = filter(current, previous, filtered);
            int at = y * (stride + 1);
            scanlines[at] = (byte) best;
            System.arraycopy(filtered[best], 0, scanlines, at + 1, stride);
            byte[] swap = previous;
            previous = current;
            current = swap;
        }

        ByteArrayOutputStream png = new ByteArrayOutputStream(256 + scanlines.length / 2);
        png.write(SIGNATURE, 0, SIGNATURE.length);
        byte[] header = new byte[13];
        putInt(header, 0, width);
        putInt(header, 4, height);
        header[8] = 8; // bit depth
        header[9] = 6; // colour type: RGBA
        // compression, filter method and interlace stay 0
        chunk(png, "IHDR", header);
        chunk(png, "IDAT", deflate(scanlines));
        chunk(png, "IEND", new byte[0]);
        return png.toByteArray();
    }

    /** Fills {@code out[0..4]} with the five filters of {@code row} and returns the type to use. */
    private static int filter(byte[] row, byte[] above, byte[][] out) {
        int n = row.length;
        for (int i = 0; i < n; i++) {
            int x = row[i] & 255;
            int a = i >= BYTES_PER_PIXEL ? row[i - BYTES_PER_PIXEL] & 255 : 0;
            int b = above[i] & 255;
            int c = i >= BYTES_PER_PIXEL ? above[i - BYTES_PER_PIXEL] & 255 : 0;
            out[0][i] = (byte) x;
            out[1][i] = (byte) (x - a);
            out[2][i] = (byte) (x - b);
            out[3][i] = (byte) (x - ((a + b) >> 1));
            out[4][i] = (byte) (x - paeth(a, b, c));
        }
        int best = 0;
        long bestScore = Long.MAX_VALUE;
        for (int type = 0; type < 5; type++) {
            long score = 0;
            for (int i = 0; i < n; i++) score += Math.abs((int) out[type][i]);
            if (score < bestScore) {
                bestScore = score;
                best = type;
            }
        }
        return best;
    }

    private static int paeth(int a, int b, int c) {
        int p = a + b - c;
        int pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        if (pa <= pb && pa <= pc) return a;
        return pb <= pc ? b : c;
    }

    private static byte[] deflate(byte[] data) {
        Deflater deflater = new Deflater(Deflater.BEST_COMPRESSION);
        try {
            deflater.setInput(data);
            deflater.finish();
            ByteArrayOutputStream out = new ByteArrayOutputStream(data.length / 2 + 64);
            byte[] buffer = new byte[8192];
            while (!deflater.finished()) {
                int n = deflater.deflate(buffer);
                out.write(buffer, 0, n);
            }
            return out.toByteArray();
        } finally {
            deflater.end();
        }
    }

    private static void chunk(ByteArrayOutputStream png, String type, byte[] data) {
        byte[] name = type.getBytes(StandardCharsets.US_ASCII);
        byte[] length = new byte[4];
        putInt(length, 0, data.length);
        png.write(length, 0, 4);
        png.write(name, 0, 4);
        png.write(data, 0, data.length);
        CRC32 crc = new CRC32();
        crc.update(name);
        crc.update(data);
        byte[] check = new byte[4];
        putInt(check, 0, (int) crc.getValue());
        png.write(check, 0, 4);
    }

    private static void putInt(byte[] to, int at, int value) {
        to[at] = (byte) (value >>> 24);
        to[at + 1] = (byte) (value >>> 16);
        to[at + 2] = (byte) (value >>> 8);
        to[at + 3] = (byte) value;
    }
}
