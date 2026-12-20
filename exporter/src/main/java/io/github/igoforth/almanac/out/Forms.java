package io.github.igoforth.almanac.out;

import java.lang.reflect.Field;
import java.util.List;

import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraftforge.fluids.Fluid;
import net.minecraftforge.fluids.FluidStack;

import io.github.igoforth.almanac.reflect.Reflect;

/**
 * The raw forms of DESIGN §7 ({@code packages/schema/src/raw/common.ts}): stacks, fluids, alternative lists and
 * slots. They carry facts only. A zero-size GT stack keeps {@code "n": 0}, a wildcard meta keeps 32767, and the
 * meta is the stack's raw damage value rather than {@code getItemDamage()}, which an item may override. Item and
 * fluid identity is by name; no runtime numeric id is ever written. A fact the contract cannot hold throws
 * {@link Unrepresentable}, and the collector skips that record and counts the reason in its notes.
 */
public final class Forms {

    /** {@code ItemStack.itemDamage}: package-private, so read by reflection under its MCP or SRG name. */
    private static final Field ITEM_DAMAGE = Reflect.field(ItemStack.class, "itemDamage", "field_77991_e");

    public static final int MAX_META = 32767;
    public static final int ALWAYS = 10000;

    /** {@code Number.MAX_SAFE_INTEGER}: the largest integer zod's {@code z.int()} accepts. */
    public static final long MAX_SAFE_INTEGER = 9007199254740991L;

    private Forms() {}

    /** A fact the raw contract has no way to hold; {@link #getMessage()} is the reason, without values. */
    public static final class Unrepresentable extends RuntimeException {

        private static final long serialVersionUID = 1L;

        public Unrepresentable(String reason) {
            super(reason, null, false, false);
        }
    }

    /** The item's registry name exactly as registered, case kept, or {@code null} when it has none. */
    public static String registryName(Item item) {
        Object name = item == null ? null : Item.itemRegistry.getNameForObject(item);
        return name == null ? null : name.toString();
    }

    /**
     * The meta of the item key (DESIGN §6.1), by the rule the alu body uses for every stack it reports:
     * {@code isItemStackDamageable() ? 0 : getItemDamage()}, so dataset keys join with what a player holds.
     * The wildcard 32767 stored in recipe and ore inputs stays as it is. The rule runs on a copy, because
     * some items' {@code getDamage} writes NBT into the stack (GT++ {@code BaseItemDamageable}).
     */
    public static int meta(ItemStack stack) {
        int stored = Reflect.getInt(ITEM_DAMAGE, stack);
        if (stored == MAX_META) return stored;
        ItemStack copy = stack.copy();
        return copy.isItemStackDamageable() ? 0 : copy.getItemDamage();
    }

    /** {@code {"r", "m", "n", "nbt"?}}. */
    public static Json.Obj stack(ItemStack stack) {
        Json.Obj form = item(stack);
        if (stack.stackSize < 0) throw new Unrepresentable("a negative stack size");
        form.put("n", Integer.valueOf(stack.stackSize));
        if (stack.stackTagCompound != null) form.put("nbt", NbtJson.compound(stack.stackTagCompound));
        return form;
    }

    /** {@code {"r", "m"}}: an ore-dictionary member. */
    public static Json.Obj item(ItemStack stack) {
        String name = registryName(stack.getItem());
        if (name == null) throw new Unrepresentable("an item without a registry name");
        int meta = meta(stack);
        if (meta < 0 || meta > MAX_META) throw new Unrepresentable("a meta outside 0-32767");
        return Json.obj().put("r", name).put("m", Integer.valueOf(meta));
    }

    /** {@code {"f", "l"}}. */
    public static Json.Obj fluid(FluidStack stack) {
        Fluid fluid = stack.getFluid();
        if (fluid == null || fluid.getName() == null) throw new Unrepresentable("a fluid that is not registered");
        if (stack.amount < 0) throw new Unrepresentable("a negative fluid amount");
        // FluidForm has no NBT field; leaving the tag out would describe a different fluid stack.
        if (stack.tag != null) throw new Unrepresentable("a fluid stack with NBT");
        return Json.obj().put("f", fluid.getName()).put("l", Integer.valueOf(stack.amount));
    }

    /** {@code {"any", "ore"?, "n"}}; {@code ore} is set only when the game took the list from that ore name. */
    public static Json.Obj alternatives(List<Object> members, String ore, int count) {
        if (members.isEmpty()) throw new Unrepresentable("an empty alternative list");
        if (count < 0) throw new Unrepresentable("a negative stack size");
        Json.Obj form = Json.obj().put("any", members);
        if (ore != null) form.put("ore", ore);
        return form.put("n", Integer.valueOf(count));
    }

    /** {@code {"i"}}. */
    public static Json.Obj slot(Json.Obj ingredient) {
        return Json.obj().put("i", ingredient);
    }

    /** Sets {@code chance} (1/10000) unless it is {@link #ALWAYS}. */
    public static Json.Obj chance(Json.Obj slot, int chance) {
        if (chance == ALWAYS) return slot;
        if (chance < 0 || chance > ALWAYS) throw new Unrepresentable("a chance outside 0-10000");
        return slot.put("chance", Integer.valueOf(chance));
    }

    /**
     * A value of the {@code Extra} form ({@code int | string | boolean}), or {@code null} for one it cannot hold,
     * which the caller leaves out and counts:
     * <ul>
     * <li>{@code Integer}, {@code Long}, {@code Short}, {@code Byte}: the integer, within the safe-integer range;</li>
     * <li>{@code Boolean}, {@code String}: the value; an enum constant: its {@code name()};</li>
     * <li>{@code Float}, {@code Double}: {@code Float.toHexString} / {@code Double.toHexString}, which every JDK spells the same (decimal {@code toString} changed in JDK 19, and releases run on JDK 17 to 25);</li>
     * <li>{@code ItemStack}: {@link #itemKey};</li>
     * <li>{@code FluidStack}: {@code <fluid name>*<amount>}.</li>
     * </ul>
     */
    public static Object extraValue(Object value) {
        if (value instanceof Integer || value instanceof Short || value instanceof Byte) {
            return Integer.valueOf(((Number) value).intValue());
        }
        if (value instanceof Long) {
            long l = ((Long) value).longValue();
            return l > MAX_SAFE_INTEGER || l < -MAX_SAFE_INTEGER ? null : value;
        }
        if (value instanceof Boolean || value instanceof String) return value;
        if (value instanceof Enum) return ((Enum<?>) value).name();
        if (value instanceof Float) return Float.toHexString(((Float) value).floatValue());
        if (value instanceof Double) return Double.toHexString(((Double) value).doubleValue());
        if (value instanceof ItemStack) return itemKey((ItemStack) value);
        if (value instanceof FluidStack) {
            FluidStack stack = (FluidStack) value;
            Fluid fluid = stack.getFluid();
            return fluid == null || fluid.getName() == null ? null : fluid.getName() + "*" + stack.amount;
        }
        return null;
    }

    /**
     * The item key {@code <registry>@<meta>} with the raw meta, plus {@code +nbt} when the stack carries a
     * non-empty compound (its canonical form is the builder's job); {@code null} without a registry name.
     */
    public static String itemKey(ItemStack stack) {
        String name = registryName(stack.getItem());
        if (name == null) return null;
        return name + "@" + meta(stack) + (hasNbt(stack) ? "+nbt" : "");
    }

    /** Whether the stack carries a non-empty NBT compound. */
    public static boolean hasNbt(ItemStack stack) {
        return stack.stackTagCompound != null && !stack.stackTagCompound.hasNoTags();
    }

    /** Marks a slot whose item must be present but is not used up. */
    public static Json.Obj kept(Json.Obj slot) {
        return slot.put("consumed", Boolean.FALSE);
    }
}
