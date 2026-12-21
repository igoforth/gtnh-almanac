package io.github.igoforth.almanac.client.icons;

/**
 * Where each icon of one batch goes in the off-screen target. Every icon is drawn twice at the same cell: on black
 * in the lower half of the target and on white in the upper half, and {@link Matte} recovers its transparency from
 * the pair. The target is at most 2048 px wide with halves of at most 512 px, whatever the cell size, so a batch at
 * the default 32 px is alu's 64 columns by 16 rows, 1024 icons. Positions are OpenGL's: rows count from the bottom.
 */
final class Layout {

    static final int MAX_WIDTH = 2048;
    static final int MAX_HALF = 512;

    /** The cell's side in pixels. */
    final int size;
    final int columns;
    final int rows;
    /** Icons per batch. */
    final int capacity;
    /** The target's width. */
    final int width;
    /** The height of one half: the black half is rows {@code [0, half)}, the white half rows {@code [half, height)}. */
    final int half;
    final int height;

    Layout(int size) {
        if (size <= 0) throw new IllegalArgumentException("a cell of " + size + " px");
        this.size = size;
        this.columns = Math.max(1, MAX_WIDTH / size);
        this.rows = Math.max(1, MAX_HALF / size);
        this.capacity = columns * rows;
        this.width = columns * size;
        this.half = rows * size;
        this.height = 2 * half;
    }

    /** The left column of cell {@code k}. */
    int x(int k) {
        return (k % columns) * size;
    }

    /** The bottom row of cell {@code k}'s black copy; its white copy starts {@link #half} rows higher. */
    int y(int k) {
        return (rows - 1 - k / columns) * size;
    }
}
