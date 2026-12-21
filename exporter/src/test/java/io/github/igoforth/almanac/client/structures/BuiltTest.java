package io.github.igoforth.almanac.client.structures;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;

class BuiltTest {

    private static final String CASING = "gregtech:gt.blockcasings";
    private static final String MACHINE = "gregtech:gt.blockmachines";

    /** A 3x1x1 row: casing, controller, casing; the controller in the middle. */
    private static Built row(int casingMeta, String facing) {
        Palette palette = new Palette();
        Runs.Encoder runs = new Runs.Encoder();
        runs.add(palette.indexOf(CASING, casingMeta));
        runs.add(palette.indexOf(MACHINE, 0));
        runs.add(palette.indexOf(CASING, casingMeta));
        return new Built(3, 1, 1, 1, 0, 0, facing, palette.entries(), runs.finish());
    }

    @Test
    void thePaletteStartsWithAirAndNumbersBlocksByFirstAppearance() {
        Palette palette = new Palette();
        assertEquals(0, palette.indexOf("minecraft:air", 0));
        assertEquals(1, palette.indexOf(CASING, 2));
        assertEquals(2, palette.indexOf(MACHINE, 0));
        assertEquals(1, palette.indexOf(CASING, 2));
        assertEquals(3, palette.indexOf(CASING, 3));
        assertEquals(Arrays.asList(BlockRef.AIR, new BlockRef(CASING, 2), new BlockRef(MACHINE, 0), new BlockRef(CASING, 3)),
            palette.entries());
    }

    @Test
    void refusesRefsTheContractCannotHold() {
        assertThrows(Forms.Unrepresentable.class, () -> new BlockRef("", 0));
        assertThrows(Forms.Unrepresentable.class, () -> new BlockRef(CASING, 32768));
        assertThrows(Forms.Unrepresentable.class, () -> new BlockRef(CASING, -1));
    }

    @Test
    void writesTheRecordFields() {
        Json.Obj record = row(2, "south").into(Json.obj());
        assertEquals(
            "{\"size\":[3,1,1],\"origin\":[1,0,0],\"facing\":\"south\",\"palette\":[{\"r\":\"minecraft:air\",\"m\":0},"
                + "{\"r\":\"gregtech:gt.blockcasings\",\"m\":2},{\"r\":\"gregtech:gt.blockmachines\",\"m\":0}],"
                + "\"runs\":[1,1,2,1,1,1]}",
            record.toString());
    }

    @Test
    void equalStructuresAreEqual() {
        assertEquals(row(2, "south"), row(2, "south"));
        assertEquals(row(2, "south").hashCode(), row(2, "south").hashCode());
        assertNotEquals(row(2, "south"), row(3, "south"));
        assertNotEquals(row(2, "south"), row(2, "north"));
    }

    @Test
    void refusesPartsThatDoNotDescribeABox() {
        List<BlockRef> palette = Arrays.asList(BlockRef.AIR, new BlockRef(CASING, 2));
        assertThrows(IllegalArgumentException.class, () -> new Built(2, 1, 1, 0, 0, 0, "south", palette, new int[] { 1, 1 }));
        assertThrows(IllegalArgumentException.class, () -> new Built(2, 1, 1, 2, 0, 0, "south", palette, new int[] { 1, 2 }));
        assertThrows(IllegalArgumentException.class, () -> new Built(2, 1, 1, 0, 0, 0, "sideways", palette, new int[] { 1, 2 }));
        assertThrows(IllegalArgumentException.class, () -> new Built(2, 1, 1, 0, 0, 0, "south",
            Arrays.asList(new BlockRef(CASING, 2)), new int[] { 0, 2 }));
        assertThrows(IllegalArgumentException.class, () -> new Built(2, 1, 1, 0, 0, 0, "south", palette, new int[] { 2, 2 }));
    }

    @Test
    void tiersWithEqualStructuresMergeEvenWhenApart() {
        TierGroups groups = new TierGroups();
        groups.add(1, row(2, "south"));
        groups.add(2, row(2, "south"));
        groups.add(3, row(3, "south"));
        groups.add(4, row(2, "south"));
        List<Map.Entry<Built, List<Integer>>> entries = groups.entries();
        assertEquals(2, entries.size());
        assertEquals(row(2, "south"), entries.get(0).getKey());
        assertEquals(Arrays.asList(1, 2, 4), entries.get(0).getValue());
        assertEquals(row(3, "south"), entries.get(1).getKey());
        assertEquals(Arrays.asList(3), entries.get(1).getValue());
    }

    @Test
    void tellsMachinePartsApartByTheirPickedItem() {
        Palette palette = new Palette();
        int controller = palette.indexOf(MACHINE, 0, MACHINE, 1000);
        int hatch = palette.indexOf(MACHINE, 0, MACHINE, 38);
        int bare = palette.indexOf(MACHINE, 0);
        assertEquals(1, controller);
        assertEquals(2, hatch);
        assertEquals(3, bare);
        assertEquals(1, palette.indexOf(MACHINE, 0, MACHINE, 1000));
        assertEquals(4, palette.size());
    }

    @Test
    void writesTheItemFormOnlyWhenThereIsOne() {
        assertEquals(
            "{\"r\":\"gregtech:gt.blockmachines\",\"m\":0,\"item\":{\"r\":\"gregtech:gt.blockmachines\",\"m\":1000}}",
            new BlockRef(MACHINE, 0, MACHINE, 1000).json().toString());
        assertEquals("{\"r\":\"minecraft:log\",\"m\":4}", new BlockRef("minecraft:log", 4).json().toString());
        assertEquals("{\"r\":\"minecraft:air\",\"m\":0}", BlockRef.AIR.json().toString());
    }

    @Test
    void leavesOutAnItemFormTheContractCannotHold() {
        assertEquals(new BlockRef(CASING, 2), new BlockRef(CASING, 2, "", 5));
        assertEquals(new BlockRef(CASING, 2), new BlockRef(CASING, 2, CASING, 40000));
        assertNotEquals(new BlockRef(CASING, 2), new BlockRef(CASING, 2, CASING, 2));
    }
}
