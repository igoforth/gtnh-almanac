package io.github.igoforth.almanac.out;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.List;

import net.minecraft.nbt.NBTBase;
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

import io.github.igoforth.almanac.reflect.Reflect;

/**
 * Typed NBT JSON (DESIGN §6.1, {@code packages/schema/src/nbt.ts}). The root compound is a plain object that maps
 * tag names to typed values; a typed value is a one-key object naming its tag type. Longs are decimal strings, and
 * floats and doubles are their IEEE-754 bits in lowercase hex, so no value is rounded. Compound keys are written in
 * sorted order, which makes the output deterministic; the builder canonicalizes again regardless.
 */
public final class NbtJson {

    /** {@code NBTTagList.tagList}, private in every mapping. */
    private static final Field TAG_LIST = Reflect.field(NBTTagList.class, "tagList", "field_74747_a");

    private NbtJson() {}

    /** The root form: tag name to typed value. */
    public static Json.Obj compound(NBTTagCompound compound) {
        List<String> names = new ArrayList<String>();
        for (Object name : compound.func_150296_c()) names.add((String) name);
        Collections.sort(names);
        Json.Obj out = Json.obj();
        for (String name : names) out.put(name, value(compound.getTag(name)));
        return out;
    }

    /** One typed value. */
    public static Json.Obj value(NBTBase tag) {
        switch (tag.getId()) {
            case 1:
                return Json.obj().put("b", Integer.valueOf(((NBTTagByte) tag).func_150290_f()));
            case 2:
                return Json.obj().put("s", Integer.valueOf(((NBTTagShort) tag).func_150289_e()));
            case 3:
                return Json.obj().put("i", Integer.valueOf(((NBTTagInt) tag).func_150287_d()));
            case 4:
                return Json.obj().put("l", Long.toString(((NBTTagLong) tag).func_150291_c()));
            case 5:
                return Json.obj().put("f", hex(Float.floatToRawIntBits(((NBTTagFloat) tag).func_150288_h()), 8));
            case 6:
                return Json.obj().put("d", hex(Double.doubleToRawLongBits(((NBTTagDouble) tag).func_150286_g()), 16));
            case 7:
                return Json.obj().put("ba", Base64.getEncoder().encodeToString(((NBTTagByteArray) tag).func_150292_c()));
            case 8:
                return Json.obj().put("str", ((NBTTagString) tag).func_150285_a_());
            case 9: {
                List<Object> elements = Json.arr();
                for (Object element : (List<?>) Reflect.get(TAG_LIST, tag)) elements.add(value((NBTBase) element));
                return Json.obj().put("list", elements);
            }
            case 10:
                return Json.obj().put("c", compound((NBTTagCompound) tag));
            case 11: {
                List<Object> ints = Json.arr();
                for (int i : ((NBTTagIntArray) tag).func_150302_c()) ints.add(Integer.valueOf(i));
                return Json.obj().put("ia", ints);
            }
            default:
                throw new IllegalArgumentException("NBT tag type " + tag.getId() + " has no typed JSON form");
        }
    }

    /** {@code bits} as exactly {@code digits} lowercase hex digits. */
    static String hex(long bits, int digits) {
        String hex = Long.toHexString(digits == 8 ? bits & 0xFFFFFFFFL : bits);
        StringBuilder out = new StringBuilder(digits);
        for (int pad = hex.length(); pad < digits; pad++) out.append('0');
        return out.append(hex).toString();
    }
}
