package io.github.igoforth.almanac.client;

import net.minecraft.block.Block;
import net.minecraft.init.Blocks;
import net.minecraft.item.ItemStack;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.LimitReached;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.run.Collector;

/**
 * {@code nei-items} ({@code NeiItemRecord}): NEI's item list in order, the item catalog (DESIGN §4). {@code index}
 * is the stack's position in NEI's list, kept for presentation; fluid display entries are left out (fluids have
 * their own collectors) and counted. {@code block} says whether the item places a block; {@code mod} is the
 * registry name's domain.
 */
public final class NeiItems implements Collector {

    @Override
    public String id() {
        return "nei-items";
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
        Skips skipped = new Skips("stack");
        try {
            for (NeiList.Entry entry : list.entries) {
                Json.Obj record;
                try {
                    ItemStack stack = entry.stack;
                    int maxStack = stack.getMaxStackSize();
                    if (maxStack < 1) throw new Forms.Unrepresentable("a maximum stack size below 1");
                    record = Json.obj()
                        .put("index", Integer.valueOf(entry.index))
                        .put("stack", Forms.stack(stack))
                        .put("maxStack", Integer.valueOf(maxStack))
                        .put("block", Boolean.valueOf(Block.getBlockFromItem(stack.getItem()) != Blocks.air))
                        .put("mod", Text.domain(Forms.registryName(stack.getItem())));
                } catch (Forms.Unrepresentable e) {
                    skipped.add(e.getMessage());
                    continue;
                } catch (Throwable t) {
                    if (t instanceof LimitReached) throw (LimitReached) t;
                    if (t instanceof VirtualMachineError) throw (VirtualMachineError) t;
                    skipped.threw(t);
                    continue;
                }
                sink.write(record);
            }
        } finally {
            for (String note : list.notes()) sink.note(note);
            skipped.note(sink);
        }
    }
}
