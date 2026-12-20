package io.github.igoforth.almanac.server;

import java.util.ArrayList;
import java.util.Map;

import net.minecraft.item.ItemStack;
import net.minecraft.item.crafting.FurnaceRecipes;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.run.Collector;

/** {@code smelting} ({@code SmeltingRecord}): {@code FurnaceRecipes.smelting().getSmeltingList()}. */
public final class Smelting implements Collector {

    @Override
    public String id() {
        return "smelting";
    }

    @Override
    public Side side() {
        return Side.SERVER;
    }

    @Override
    public boolean present() {
        return true;
    }

    @Override
    public void collect(Sink sink) {
        Skips skipped = new Skips("recipe");
        try {
            Map<?, ?> recipes = FurnaceRecipes.smelting().getSmeltingList();
            for (Map.Entry<?, ?> entry : new ArrayList<Map.Entry<?, ?>>(recipes.entrySet())) {
                if (!(entry.getKey() instanceof ItemStack) || !(entry.getValue() instanceof ItemStack)) {
                    skipped.add("an entry that is not an ItemStack pair");
                    continue;
                }
                Json.Obj record;
                try {
                    record = Json.obj()
                        .put("in", Forms.stack((ItemStack) entry.getKey()))
                        .put("out", Forms.stack((ItemStack) entry.getValue()));
                } catch (Forms.Unrepresentable e) {
                    skipped.add(e.getMessage());
                    continue;
                } catch (RuntimeException e) {
                    skipped.threw(e);
                    continue;
                }
                sink.write(record);
            }
        } finally {
            skipped.note(sink);
        }
    }
}
