package io.github.igoforth.almanac.client.structures;

import java.util.Arrays;
import java.util.List;

import io.github.igoforth.almanac.out.Json;

/**
 * The run-length encoding of a structure's box in {@code StructureRecord}: {@code [paletteIndex, count, …]} over
 * the cells in the order {@code index = (y * sz + z) * sx + x}, that is {@code y} outermost, then {@code z}, then
 * {@code x}. Every run has a count of at least 1, and the counts add up to {@code sx * sy * sz}.
 */
public final class Runs {

    private Runs() {}

    /** The position of cell {@code (x, y, z)} in the encoding order of a box {@code sx} wide and {@code sz} deep. */
    public static int index(int x, int y, int z, int sx, int sz) {
        return (y * sz + z) * sx + x;
    }

    /** Builds the encoding one cell at a time, in the encoding order. */
    public static final class Encoder {

        private int[] out = new int[16];
        private int length;
        private int current = -1;
        private int count;

        public void add(int paletteIndex) {
            if (paletteIndex < 0) throw new IllegalArgumentException("a negative palette index");
            if (paletteIndex == current) {
                count++;
                return;
            }
            flush();
            current = paletteIndex;
            count = 1;
        }

        /** The runs of every cell added so far; the encoder starts over afterwards. */
        public int[] finish() {
            flush();
            int[] runs = Arrays.copyOf(out, length);
            length = 0;
            current = -1;
            count = 0;
            return runs;
        }

        private void flush() {
            if (count == 0) return;
            if (length + 2 > out.length) out = Arrays.copyOf(out, out.length * 2);
            out[length++] = current;
            out[length++] = count;
        }
    }

    /** The runs of {@code cells}, palette indices already in the encoding order. */
    public static int[] encode(int[] cells) {
        Encoder encoder = new Encoder();
        for (int cell : cells) encoder.add(cell);
        return encoder.finish();
    }

    /**
     * Checks that {@code runs} encode exactly {@code cells} cells with indices below {@code paletteSize}.
     *
     * @throws IllegalArgumentException naming the first thing that is wrong
     */
    public static void check(int[] runs, long cells, int paletteSize) {
        if (runs.length % 2 != 0) throw new IllegalArgumentException("runs of odd length " + runs.length);
        long covered = 0;
        for (int i = 0; i < runs.length; i += 2) {
            if (runs[i] < 0 || runs[i] >= paletteSize) {
                throw new IllegalArgumentException("run " + i / 2 + " names palette entry " + runs[i] + " of " + paletteSize);
            }
            if (runs[i + 1] < 1) throw new IllegalArgumentException("run " + i / 2 + " has count " + runs[i + 1]);
            covered += runs[i + 1];
        }
        if (covered != cells) throw new IllegalArgumentException("runs cover " + covered + " of " + cells + " cells");
    }

    /** The palette index of every cell, in the encoding order. */
    public static int[] decode(int[] runs, int cells, int paletteSize) {
        check(runs, cells, paletteSize);
        int[] out = new int[cells];
        int at = 0;
        for (int i = 0; i < runs.length; i += 2) {
            Arrays.fill(out, at, at + runs[i + 1], runs[i]);
            at += runs[i + 1];
        }
        return out;
    }

    /** The runs as a raw JSON array. */
    public static List<Object> json(int[] runs) {
        List<Object> out = Json.arr();
        for (int value : runs) out.add(Integer.valueOf(value));
        return out;
    }
}
