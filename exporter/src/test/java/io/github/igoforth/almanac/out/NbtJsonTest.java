package io.github.igoforth.almanac.out;

import static org.junit.jupiter.api.Assertions.assertEquals;

import net.minecraft.nbt.NBTTagByte;
import net.minecraft.nbt.NBTTagByteArray;
import net.minecraft.nbt.NBTTagCompound;
import net.minecraft.nbt.NBTTagDouble;
import net.minecraft.nbt.NBTTagFloat;
import net.minecraft.nbt.NBTTagInt;
import net.minecraft.nbt.NBTTagIntArray;
import net.minecraft.nbt.NBTTagList;
import net.minecraft.nbt.NBTTagLong;
import net.minecraft.nbt.NBTTagShort;
import net.minecraft.nbt.NBTTagString;

import org.junit.jupiter.api.Test;

class NbtJsonTest {

    private static String typed(net.minecraft.nbt.NBTBase tag) {
        return NbtJson.value(tag).toString();
    }

    @Test
    void writesEveryPrimitiveType() {
        assertEquals("{\"b\":-128}", typed(new NBTTagByte((byte) -128)));
        assertEquals("{\"b\":127}", typed(new NBTTagByte((byte) 127)));
        assertEquals("{\"s\":-32768}", typed(new NBTTagShort((short) -32768)));
        assertEquals("{\"i\":-2147483648}", typed(new NBTTagInt(Integer.MIN_VALUE)));
        assertEquals("{\"i\":2147483647}", typed(new NBTTagInt(Integer.MAX_VALUE)));
        assertEquals("{\"str\":\"Notes \\\"1\\\"\"}", typed(new NBTTagString("Notes \"1\"")));
        assertEquals("{\"str\":\"\"}", typed(new NBTTagString("")));
    }

    @Test
    void writesLongsAsDecimalStrings() {
        assertEquals("{\"l\":\"0\"}", typed(new NBTTagLong(0L)));
        assertEquals("{\"l\":\"-5\"}", typed(new NBTTagLong(-5L)));
        assertEquals("{\"l\":\"9223372036854775807\"}", typed(new NBTTagLong(Long.MAX_VALUE)));
        assertEquals("{\"l\":\"-9223372036854775808\"}", typed(new NBTTagLong(Long.MIN_VALUE)));
    }

    @Test
    void writesFloatBitsAsEightHexDigits() {
        assertEquals("{\"f\":\"3fc00000\"}", typed(new NBTTagFloat(1.5f)));
        assertEquals("{\"f\":\"00000000\"}", typed(new NBTTagFloat(0.0f)));
        assertEquals("{\"f\":\"80000000\"}", typed(new NBTTagFloat(-0.0f)));
        assertEquals("{\"f\":\"bf800000\"}", typed(new NBTTagFloat(-1.0f)));
        assertEquals("{\"f\":\"00000001\"}", typed(new NBTTagFloat(Float.MIN_VALUE)));
        assertEquals("{\"f\":\"7f800000\"}", typed(new NBTTagFloat(Float.POSITIVE_INFINITY)));
        assertEquals("{\"f\":\"7fc00000\"}", typed(new NBTTagFloat(Float.NaN)));
    }

    @Test
    void writesDoubleBitsAsSixteenHexDigits() {
        assertEquals("{\"d\":\"40c3880000000000\"}", typed(new NBTTagDouble(10000.0)));
        assertEquals("{\"d\":\"3fb999999999999a\"}", typed(new NBTTagDouble(0.1)));
        assertEquals("{\"d\":\"0000000000000000\"}", typed(new NBTTagDouble(0.0)));
        assertEquals("{\"d\":\"8000000000000000\"}", typed(new NBTTagDouble(-0.0)));
        assertEquals("{\"d\":\"0000000000000001\"}", typed(new NBTTagDouble(Double.MIN_VALUE)));
        assertEquals("{\"d\":\"c000000000000000\"}", typed(new NBTTagDouble(-2.0)));
    }

    @Test
    void writesArrays() {
        assertEquals("{\"ba\":\"AQL/gA==\"}", typed(new NBTTagByteArray(new byte[] { 1, 2, -1, -128 })));
        assertEquals("{\"ba\":\"\"}", typed(new NBTTagByteArray(new byte[0])));
        assertEquals("{\"ia\":[1,-2,2147483647]}", typed(new NBTTagIntArray(new int[] { 1, -2, Integer.MAX_VALUE })));
        assertEquals("{\"ia\":[]}", typed(new NBTTagIntArray(new int[0])));
    }

    @Test
    void writesNestedListsAndCompounds() {
        NBTTagCompound page = new NBTTagCompound();
        page.setString("text", "one");
        page.setByte("bold", (byte) 1);

        NBTTagList pages = new NBTTagList();
        pages.appendTag(page);
        pages.appendTag(new NBTTagCompound());

        NBTTagList inner = new NBTTagList();
        inner.appendTag(new NBTTagInt(3));
        NBTTagList outer = new NBTTagList();
        outer.appendTag(inner);
        outer.appendTag(new NBTTagList());

        NBTTagCompound display = new NBTTagCompound();
        display.setInteger("color", 0xFF00FF);

        NBTTagCompound root = new NBTTagCompound();
        root.setTag("pages", pages);
        root.setTag("grid", outer);
        root.setTag("display", display);
        root.setTag("empty", new NBTTagList());
        root.setDouble("charge", 10000.0);
        root.setFloat("speed", 1.5f);
        root.setLong("time", 123L);
        root.setShort("count", (short) 2);

        assertEquals(
            "{\"charge\":{\"d\":\"40c3880000000000\"},"
                + "\"count\":{\"s\":2},"
                + "\"display\":{\"c\":{\"color\":{\"i\":16711935}}},"
                + "\"empty\":{\"list\":[]},"
                + "\"grid\":{\"list\":[{\"list\":[{\"i\":3}]},{\"list\":[]}]},"
                + "\"pages\":{\"list\":[{\"c\":{\"bold\":{\"b\":1},\"text\":{\"str\":\"one\"}}},{\"c\":{}}]},"
                + "\"speed\":{\"f\":\"3fc00000\"},"
                + "\"time\":{\"l\":\"123\"}}",
            NbtJson.compound(root).toString());
    }

    @Test
    void writesAnEmptyRootAsAnEmptyObject() {
        assertEquals("{}", NbtJson.compound(new NBTTagCompound()).toString());
    }

    @Test
    void sortsCompoundKeysByUtf16CodeUnits() {
        NBTTagCompound root = new NBTTagCompound();
        root.setByte("b", (byte) 0);
        root.setByte("B", (byte) 0);
        root.setByte("a", (byte) 0);
        root.setByte("_", (byte) 0);
        assertEquals("{\"B\":{\"b\":0},\"_\":{\"b\":0},\"a\":{\"b\":0},\"b\":{\"b\":0}}", NbtJson.compound(root).toString());
    }
}
