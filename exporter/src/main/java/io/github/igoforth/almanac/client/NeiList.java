package io.github.igoforth.almanac.client;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import net.minecraft.item.ItemStack;

import codechicken.nei.ItemList;
import io.github.igoforth.almanac.out.Forms;

/**
 * A snapshot of NEI's item list, the item catalog of DESIGN §4: every stack in NEI's order with its position.
 * Fluid display entries and stacks without a registry name are left out and counted; fluids have their own
 * collectors. Every client collector that goes over "the items" (nei-items, names, tooltips, icons) reads this.
 */
public final class NeiList {

    /** One listed stack and its position in NEI's list. */
    public static final class Entry {

        public final int index;
        public final ItemStack stack;

        Entry(int index, ItemStack stack) {
            this.index = index;
            this.stack = stack;
        }
    }

    public final List<Entry> entries;
    /** Fluid display entries left out. */
    public final int displays;
    /** Null stacks, or stacks whose item has no registry name, left out. */
    public final int unnamed;

    private NeiList(List<Entry> entries, int displays, int unnamed) {
        this.entries = Collections.unmodifiableList(entries);
        this.displays = displays;
        this.unnamed = unnamed;
    }

    /** Reads NEI's list as it is now. NEI replaces the list object when it reloads, so a copy is read. */
    public static NeiList read() {
        List<ItemStack> listed = new ArrayList<ItemStack>(ItemList.items);
        List<Entry> entries = new ArrayList<Entry>(listed.size());
        int displays = 0, unnamed = 0;
        for (int i = 0; i < listed.size(); i++) {
            ItemStack stack = listed.get(i);
            if (stack == null || stack.getItem() == null || Forms.registryName(stack.getItem()) == null) {
                unnamed++;
            } else if (FluidDisplays.isDisplay(stack)) {
                displays++;
            } else {
                entries.add(new Entry(i, stack));
            }
        }
        return new NeiList(entries, displays, unnamed);
    }

    /** The notes every collector that reads this list adds, so its counts explain themselves. */
    public List<String> notes() {
        List<String> notes = new ArrayList<String>();
        if (displays > 0) notes.add("left out " + displays + " fluid display entries of NEI's item list");
        if (unnamed > 0) notes.add("left out " + unnamed + " entries of NEI's item list without a registry name");
        return notes;
    }
}
