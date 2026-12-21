package io.github.igoforth.almanac.client.structures;

import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;

/**
 * One palette entry: the block as placed (registry name and world meta in 0–32767) and, when there is one, the item
 * a player places to get it ({@code item: {r, m}}). The item is what tells GregTech's machine parts apart: they are
 * all {@code gregtech:gt.blockmachines}, and only the picked item carries the machine's id. Both forms are part of
 * the entry's identity.
 */
final class BlockRef {

    static final BlockRef AIR = new BlockRef("minecraft:air", 0, null, 0);

    final String r;
    final int m;
    /** The picked item's registry name, or {@code null} when the block has no item form. */
    final String itemR;
    final int itemM;

    /** A block with no item form. */
    BlockRef(String r, int m) {
        this(r, m, null, 0);
    }

    /**
     * A block and the item that places it; an item name that is {@code null} or empty, or an item meta outside
     * 0–32767, leaves the entry without an item form.
     *
     * @throws Forms.Unrepresentable for a block name or meta the contract cannot hold
     */
    BlockRef(String r, int m, String itemR, int itemM) {
        if (r == null || r.isEmpty()) throw new Forms.Unrepresentable("a placed block without a registry name");
        if (m < 0 || m > Forms.MAX_META) throw new Forms.Unrepresentable("a placed block meta outside 0-32767");
        this.r = r;
        this.m = m;
        boolean item = itemR != null && !itemR.isEmpty() && itemM >= 0 && itemM <= Forms.MAX_META;
        this.itemR = item ? itemR : null;
        this.itemM = item ? itemM : 0;
    }

    Json.Obj json() {
        Json.Obj o = Json.obj().put("r", r).put("m", Integer.valueOf(m));
        if (itemR != null) o.put("item", Json.obj().put("r", itemR).put("m", Integer.valueOf(itemM)));
        return o;
    }

    @Override
    public boolean equals(Object other) {
        if (!(other instanceof BlockRef)) return false;
        BlockRef ref = (BlockRef) other;
        return m == ref.m && r.equals(ref.r) && itemM == ref.itemM
            && (itemR == null ? ref.itemR == null : itemR.equals(ref.itemR));
    }

    @Override
    public int hashCode() {
        return ((r.hashCode() * 31 + m) * 31 + (itemR == null ? 0 : itemR.hashCode())) * 31 + itemM;
    }

    @Override
    public String toString() {
        return r + "@" + m + (itemR == null ? "" : " (item " + itemR + "@" + itemM + ")");
    }
}
