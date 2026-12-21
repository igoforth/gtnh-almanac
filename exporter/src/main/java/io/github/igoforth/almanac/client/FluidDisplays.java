package io.github.igoforth.almanac.client;

import java.util.LinkedHashMap;
import java.util.Map;

import net.minecraft.item.ItemStack;
import net.minecraftforge.fluids.FluidStack;

import codechicken.nei.recipe.StackInfo;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.reflect.Reflect;

/**
 * Items that only draw a fluid in NEI. Their meta or NBT holds a runtime fluid id, so they never become item
 * records: a slot holding one is written as the fluid form {@code {"f", "l"}} (DESIGN §6.2). Containers (buckets,
 * cells) are real items and stay items, which is why this asks whether a stack is a display before it asks NEI
 * for the fluid: {@code StackInfo.getFluid} also answers for containers.
 */
public final class FluidDisplays {

    /**
     * The display item classes this exporter knows, with the mod that owns each. NEI's own registry of
     * stringify handlers ({@code StackInfo.isFluidDisplayItem}) is asked first; this table also catches a display
     * whose handler is missing or throws.
     */
    static final Map<String, String> KNOWN = new LinkedHashMap<String, String>();

    static {
        KNOWN.put("codechicken.nei.item.ItemFluidDisplay", "NotEnoughItems");
        KNOWN.put("gregtech.common.items.ItemFluidDisplay", "gregtech");
        KNOWN.put("gregtech.common.items.GT_FluidDisplayItem", "gregtech");
    }

    private FluidDisplays() {}

    /** The owner of the known display class {@code type} is, or extends; {@code null} for anything else. */
    static String knownOwner(Class<?> type) {
        for (Map.Entry<String, String> entry : KNOWN.entrySet()) {
            if (Reflect.isA(type, entry.getKey())) return entry.getValue();
        }
        return null;
    }

    /** Whether the stack only draws a fluid. */
    public static boolean isDisplay(ItemStack stack) {
        if (stack == null || stack.getItem() == null) return false;
        try {
            if (StackInfo.isFluidDisplayItem(stack)) return true;
        } catch (Throwable ignored) {
            // the table below still answers
        }
        return knownOwner(stack.getItem().getClass()) != null;
    }

    /**
     * The fluid form of a display stack, by fluid name and the amount the display shows; {@code null} when NEI
     * cannot tell which fluid it is.
     *
     * @throws Forms.Unrepresentable when the fluid is one the contract cannot hold
     */
    public static Json.Obj fluid(ItemStack display) {
        FluidStack fluid;
        try {
            fluid = StackInfo.getFluid(display);
        } catch (Throwable t) {
            return null;
        }
        if (fluid == null || fluid.getFluid() == null) return null;
        return Forms.fluid(fluid);
    }
}
