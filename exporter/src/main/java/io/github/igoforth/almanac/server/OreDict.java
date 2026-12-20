package io.github.igoforth.almanac.server;

import java.util.List;

import net.minecraft.item.ItemStack;
import net.minecraftforge.oredict.OreDictionary;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.run.Collector;

/** {@code oredict} ({@code OreRecord}): one record per ore name, with its members as registered (32767 = any meta). */
public final class OreDict implements Collector {

    @Override
    public String id() {
        return "oredict";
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
        Skips skipped = new Skips("member");
        try {
            for (String ore : OreDictionary.getOreNames()) {
                List<Object> members = Json.arr();
                for (ItemStack stack : OreDictionary.getOres(ore, false)) {
                    try {
                        members.add(Forms.item(stack));
                    } catch (Forms.Unrepresentable e) {
                        skipped.add(e.getMessage());
                    } catch (RuntimeException e) {
                        skipped.threw(e);
                    }
                }
                sink.write(Json.obj().put("ore", ore).put("members", members));
            }
        } finally {
            skipped.note(sink);
        }
    }
}
