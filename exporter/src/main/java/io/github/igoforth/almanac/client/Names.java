package io.github.igoforth.almanac.client;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import net.minecraft.item.ItemStack;
import net.minecraftforge.fluids.Fluid;
import net.minecraftforge.fluids.FluidRegistry;
import net.minecraftforge.fluids.FluidStack;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.LimitReached;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.run.Collector;

/**
 * {@code names} ({@code NameRecord}), written as {@code names.<lang>.jsonl.gz}: the display name of every NEI
 * item-list stack and of every registered fluid in the game's language, each with the unlocalized key it came
 * from ({@code getUnlocalizedName(stack)}, {@code Fluid.getUnlocalizedName()}), so other languages can be
 * resolved statically (DESIGN §12.5). Names are plain text: formatting codes removed, one line. A stack that asks
 * for any meta (32767) is named by its meta-0 form, as NEI and alu do.
 */
public final class Names implements Collector {

    private final String lang;

    public Names(String lang) {
        this.lang = lang;
    }

    @Override
    public String id() {
        return "names";
    }

    @Override
    public String file() {
        return "names." + lang;
    }

    @Override
    public Side side() {
        return Side.CLIENT;
    }

    @Override
    public boolean present() {
        return true;
    }

    @Override
    public void collect(Sink sink) {
        NeiList list = NeiList.read();
        Skips skippedItems = new Skips("item name");
        Skips skippedFluids = new Skips("fluid name");
        int keyless = 0;
        try {
            for (NeiList.Entry entry : list.entries) {
                Json.Obj record;
                try {
                    ItemStack stack = entry.stack;
                    ItemStack named = stack;
                    if (Forms.meta(stack) == Forms.MAX_META) {
                        named = stack.copy();
                        named.setItemDamage(0);
                    }
                    String unlocalized = named.getUnlocalizedName();
                    if (unlocalized == null) {
                        keyless++;
                        unlocalized = "";
                    }
                    record = Json.obj()
                        .put("item", Forms.stack(stack))
                        .put("name", Text.plain(named.getDisplayName()))
                        .put("unlocalized", unlocalized);
                } catch (Forms.Unrepresentable e) {
                    skippedItems.add(e.getMessage());
                    continue;
                } catch (Throwable t) {
                    rethrowFatal(t);
                    skippedItems.threw(t);
                    continue;
                }
                sink.write(record);
            }
            List<String> fluids = new ArrayList<String>(FluidRegistry.getRegisteredFluids().keySet());
            Collections.sort(fluids);
            for (String name : fluids) {
                Json.Obj record;
                try {
                    Fluid fluid = FluidRegistry.getFluid(name);
                    String unlocalized = fluid.getUnlocalizedName();
                    if (unlocalized == null) {
                        keyless++;
                        unlocalized = "";
                    }
                    record = Json.obj()
                        .put("fluid", fluid.getName())
                        .put("name", Text.plain(fluid.getLocalizedName(new FluidStack(fluid, 1000))))
                        .put("unlocalized", unlocalized);
                } catch (Throwable t) {
                    rethrowFatal(t);
                    skippedFluids.threw(t);
                    continue;
                }
                sink.write(record);
            }
        } finally {
            for (String note : list.notes()) sink.note(note);
            skippedItems.note(sink);
            skippedFluids.note(sink);
            if (keyless > 0) sink.note(keyless + " names have no unlocalized key; written with \"\"");
        }
    }

    private static void rethrowFatal(Throwable t) {
        if (t instanceof LimitReached) throw (LimitReached) t;
        if (t instanceof VirtualMachineError) throw (VirtualMachineError) t;
    }
}
