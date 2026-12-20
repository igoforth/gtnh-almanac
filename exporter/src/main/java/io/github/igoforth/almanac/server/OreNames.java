package io.github.igoforth.almanac.server;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

import net.minecraft.item.ItemStack;
import net.minecraftforge.oredict.OreDictionary;

import io.github.igoforth.almanac.out.Forms;

/**
 * Finds the ore name an ore-dictionary input list came from (DESIGN §12.3). Forge hands an ore recipe the very list
 * {@code OreDictionary.getOres(name)} returns, so list identity names it. A list that a mod copied falls back to an
 * exact match of its member set, which counts only when exactly one ore name has that set (DESIGN §6.2).
 */
final class OreNames {

    private final IdentityHashMap<List<?>, String> byList = new IdentityHashMap<List<?>, String>();
    private final Map<String, List<String>> byMembers = new HashMap<String, List<String>>();

    OreNames() {
        for (String ore : OreDictionary.getOreNames()) {
            List<ItemStack> list = OreDictionary.getOres(ore, false);
            byList.put(list, ore);
            String key = memberKey(list);
            List<String> ores = byMembers.get(key);
            if (ores == null) byMembers.put(key, ores = new ArrayList<String>(1));
            ores.add(ore);
        }
    }

    /** The ore name of {@code list}, or {@code null} when neither identity nor a unique member match names it. */
    String nameOf(List<?> list) {
        String ore = byList.get(list);
        if (ore != null) return ore;
        List<String> ores = byMembers.get(memberKey(list));
        return ores != null && ores.size() == 1 ? ores.get(0) : null;
    }

    /** The distinct {@code registry@meta} of the members, sorted; unnamed members leave no trace. */
    private static String memberKey(List<?> list) {
        TreeSet<String> members = new TreeSet<String>();
        for (Object member : list) {
            if (!(member instanceof ItemStack)) continue;
            ItemStack stack = (ItemStack) member;
            String name = Forms.registryName(stack.getItem());
            if (name != null) members.add(name + "@" + Forms.meta(stack));
        }
        return String.join("\n", members);
    }
}
