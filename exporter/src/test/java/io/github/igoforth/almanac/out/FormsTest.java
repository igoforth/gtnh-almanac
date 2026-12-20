package io.github.igoforth.almanac.out;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;

import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.nbt.NBTTagCompound;

import org.junit.jupiter.api.Test;

class FormsTest {

    /** Like GT's DecayType: an enum whose constants have bodies, so their classes are subclasses. */
    enum Decay {
        ALPHA {},
        BETA_MINUS
    }

    private static List<Object> members() {
        List<Object> members = Json.arr();
        members.add(Json.obj().put("r", "gregtech:gt.metaitem.01").put("m", Integer.valueOf(17032)).put("n", Integer.valueOf(4)));
        members.add(Json.obj().put("r", "IC2:itemPlates").put("m", Integer.valueOf(4)).put("n", Integer.valueOf(4)));
        return members;
    }

    @Test
    void omitsTheChanceWhenAlways() {
        Json.Obj slot = Forms.slot(Json.obj().put("f", "water").put("l", Integer.valueOf(1000)));
        assertEquals("{\"i\":{\"f\":\"water\",\"l\":1000}}", Forms.chance(slot, 10000).toString());
        assertEquals("{\"i\":{\"f\":\"water\",\"l\":1000},\"chance\":2500}", Forms.chance(slot, 2500).toString());
    }

    @Test
    void keepsAZeroChance() {
        Json.Obj slot = Forms.slot(Json.obj().put("f", "water").put("l", Integer.valueOf(1)));
        assertEquals("{\"i\":{\"f\":\"water\",\"l\":1},\"chance\":0}", Forms.chance(slot, 0).toString());
    }

    @Test
    void refusesChancesOutsideTheContract() {
        assertThrows(Forms.Unrepresentable.class, () -> Forms.chance(Forms.slot(Json.obj()), 10001));
        assertThrows(Forms.Unrepresentable.class, () -> Forms.chance(Forms.slot(Json.obj()), -1));
    }

    @Test
    void writesOreOnlyWhenGiven() {
        assertEquals(
            "{\"any\":[{\"r\":\"gregtech:gt.metaitem.01\",\"m\":17032,\"n\":4},{\"r\":\"IC2:itemPlates\",\"m\":4,\"n\":4}],\"n\":4}",
            Forms.alternatives(members(), null, 4).toString());
        assertEquals(
            "{\"any\":[{\"r\":\"gregtech:gt.metaitem.01\",\"m\":17032,\"n\":4},{\"r\":\"IC2:itemPlates\",\"m\":4,\"n\":4}],\"ore\":\"plateIron\",\"n\":0}",
            Forms.alternatives(members(), "plateIron", 0).toString());
    }

    @Test
    void refusesAnEmptyAlternativeList() {
        assertThrows(Forms.Unrepresentable.class, () -> Forms.alternatives(Json.arr(), "dustUnused", 1));
    }

    @Test
    void marksKeptInputs() {
        Json.Obj slot = Forms.kept(Forms.slot(Json.obj().put("r", "gregtech:gt.integrated_circuit").put("m", Integer.valueOf(1)).put("n", Integer.valueOf(0))));
        assertEquals("{\"i\":{\"r\":\"gregtech:gt.integrated_circuit\",\"m\":1,\"n\":0},\"consumed\":false}", slot.toString());
    }

    @Test
    void writesExtraValuesTheContractHolds() {
        assertEquals(Integer.valueOf(1500), Forms.extraValue(Integer.valueOf(1500)));
        assertEquals(Integer.valueOf(-3), Forms.extraValue(Short.valueOf((short) -3)));
        assertEquals(Integer.valueOf(7), Forms.extraValue(Byte.valueOf((byte) 7)));
        assertEquals(Long.valueOf(160000000000L), Forms.extraValue(Long.valueOf(160000000000L)));
        assertEquals(Long.valueOf(9007199254740991L), Forms.extraValue(Long.valueOf(9007199254740991L)));
        assertEquals(Long.valueOf(-9007199254740991L), Forms.extraValue(Long.valueOf(-9007199254740991L)));
        assertEquals(Boolean.TRUE, Forms.extraValue(Boolean.TRUE));
        assertEquals("orbit", Forms.extraValue("orbit"));
        assertEquals("ALPHA", Forms.extraValue(Decay.ALPHA));
        assertEquals("BETA_MINUS", Forms.extraValue(Decay.BETA_MINUS));
        assertEquals("0x1.0p-1", Forms.extraValue(Float.valueOf(0.5f)));
        assertEquals("0x1.2a05f2p33", Forms.extraValue(Float.valueOf(1e10f)));
        assertEquals("0x1.0p0", Forms.extraValue(Double.valueOf(1.0)));
        assertEquals("0x1.0a5045p32", Forms.extraValue(Double.valueOf(4.468e9)));
        assertEquals("0x1.999999999999ap-4", Forms.extraValue(Double.valueOf(0.1)));
        assertEquals("NaN", Forms.extraValue(Double.valueOf(Double.NaN)));
    }

    @Test
    void leavesOutExtraValuesItCannotHold() {
        assertNull(Forms.extraValue(Long.valueOf(9007199254740992L)));
        assertNull(Forms.extraValue(Long.valueOf(Long.MIN_VALUE)));
        assertNull(Forms.extraValue(new ItemStack((Item) null, 1, 0)));
        assertNull(Forms.extraValue(new int[] { 1 }));
        assertNull(Forms.extraValue(Json.obj()));
        assertNull(Forms.extraValue(null));
    }

    @Test
    void metaFollowsTheGameRuleOnACopy() {
        Item tool = new Item().setMaxDamage(100);
        assertEquals(0, Forms.meta(new ItemStack(tool, 1, 37)));
        assertEquals(32767, Forms.meta(new ItemStack(tool, 1, 32767)));
        Item plain = new Item().setHasSubtypes(true);
        assertEquals(5, Forms.meta(new ItemStack(plain, 1, 5)));
        Item overriding = new Item() {
            @Override
            public int getDamage(ItemStack stack) {
                stack.setTagCompound(new NBTTagCompound());
                return 9;
            }
        };
        ItemStack held = new ItemStack(overriding, 1, 2);
        assertEquals(9, Forms.meta(held));
        assertNull(held.getTagCompound());
    }
}
