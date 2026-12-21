package io.github.igoforth.almanac.client.structures;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;

class RunsTest {

    @Test
    void encodesRunsOfEqualIndices() {
        assertArrayEquals(new int[] { 0, 2, 1, 3, 0, 1 }, Runs.encode(new int[] { 0, 0, 1, 1, 1, 0 }));
        assertArrayEquals(new int[] { 4, 1 }, Runs.encode(new int[] { 4 }));
        assertArrayEquals(new int[0], Runs.encode(new int[0]));
    }

    @Test
    void ordersCellsWithYOutermostThenZThenX() {
        int sx = 2, sy = 3, sz = 4;
        int expected = 0;
        for (int y = 0; y < sy; y++) {
            for (int z = 0; z < sz; z++) {
                for (int x = 0; x < sx; x++) {
                    assertEquals(expected++, Runs.index(x, y, z, sx, sz));
                }
            }
        }
        assertEquals((1 * sz + 2) * sx + 1, Runs.index(1, 1, 2, sx, sz));
    }

    @Test
    void encodesABoxInTheContractOrder() {
        // A 2x2x1 box: the bottom layer is stone (1), the top layer is air (0) then glass (2).
        int sx = 2, sy = 2, sz = 1;
        int[] cells = new int[sx * sy * sz];
        cells[Runs.index(0, 0, 0, sx, sz)] = 1;
        cells[Runs.index(1, 0, 0, sx, sz)] = 1;
        cells[Runs.index(0, 1, 0, sx, sz)] = 0;
        cells[Runs.index(1, 1, 0, sx, sz)] = 2;
        assertArrayEquals(new int[] { 1, 2, 0, 1, 2, 1 }, Runs.encode(cells));
    }

    @Test
    void roundTrips() {
        int[] cells = new int[257];
        for (int i = 0; i < cells.length; i++) cells[i] = (i * 7 / 13) % 5;
        int[] runs = Runs.encode(cells);
        assertArrayEquals(cells, Runs.decode(runs, cells.length, 5));
    }

    @Test
    void theEncoderMatchesEncodeAndStartsOverAfterFinish() {
        int[] cells = { 3, 3, 0, 0, 0, 1, 3 };
        Runs.Encoder encoder = new Runs.Encoder();
        for (int cell : cells) encoder.add(cell);
        assertArrayEquals(Runs.encode(cells), encoder.finish());
        encoder.add(2);
        assertArrayEquals(new int[] { 2, 1 }, encoder.finish());
    }

    @Test
    void refusesANegativeIndex() {
        assertThrows(IllegalArgumentException.class, () -> new Runs.Encoder().add(-1));
    }

    @Test
    void checkRefusesRunsThatDoNotCoverTheBox() {
        assertThrows(IllegalArgumentException.class, () -> Runs.check(new int[] { 0, 3, 1 }, 3, 2));
        assertThrows(IllegalArgumentException.class, () -> Runs.check(new int[] { 0, 3 }, 4, 1));
        assertThrows(IllegalArgumentException.class, () -> Runs.check(new int[] { 0, 5 }, 4, 1));
        assertThrows(IllegalArgumentException.class, () -> Runs.check(new int[] { 2, 4 }, 4, 2));
        assertThrows(IllegalArgumentException.class, () -> Runs.check(new int[] { 0, 0, 1, 4 }, 4, 2));
        Runs.check(new int[] { 0, 1, 1, 3 }, 4, 2);
    }

    @Test
    void writesJsonIntegers() {
        assertEquals("[0,2,1,3]", io.github.igoforth.almanac.out.Json.write(Runs.json(new int[] { 0, 2, 1, 3 })));
    }
}
