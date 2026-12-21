package io.github.igoforth.almanac.client.blocks;

import java.awt.image.BufferedImage;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

import javax.imageio.ImageIO;

import net.minecraft.block.Block;
import net.minecraft.block.BlockFalling;
import net.minecraft.client.Minecraft;
import net.minecraft.item.Item;
import net.minecraft.item.ItemBlock;
import net.minecraft.util.IIcon;
import net.minecraft.util.ResourceLocation;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.client.NeiList;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.LimitReached;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.run.Collector;
import io.github.igoforth.almanac.run.Run;

/**
 * {@code blocks} ({@code BlockRecord}): the plain full blocks among NEI's listed stacks with the average colour of
 * their texture, ported from alu's {@code NeiExport.blocks()}. A block qualifies when it is an opaque full cube
 * with no tile entity, its item meta places that same meta (0–15), and the game does not tint it (grass and
 * leaves are grey in the file). The colour is {@link TextureColour#average} of the side texture, and of the top
 * when that differs; {@code texture} and {@code textureTop} name the files as {@code <domain>:<path>} under
 * {@code assets/<domain>/textures/blocks/}, resolved the way the texture map resolves an icon name.
 * <p>
 * {@code block} is the block's item form, so its key joins with NEI items and recipe slots: the registry name of
 * {@code Item.getItemFromBlock(block)} and {@code block.damageDropped(meta)}. A block without an item form, and a
 * second block with the item form of one already written, are left out and counted.
 */
public final class Blocks implements Collector {

    private static final int SIDE = 2;
    private static final int TOP = 1;
    /** Texture problems logged by name; the rest are only counted. */
    private static final int LOGGED = 10;

    private int logged;

    @Override
    public String id() {
        return "blocks";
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
        Skips skipped = new Skips("block stack");
        Map<String, Sample> samples = new HashMap<String, Sample>();
        Set<String> stacks = new HashSet<String>();
        Set<String> written = new HashSet<String>();
        try {
            for (NeiList.Entry entry : list.entries) {
                Item item = entry.stack.getItem();
                if (!(item instanceof ItemBlock)) continue;
                Json.Obj record;
                try {
                    int meta = Forms.meta(entry.stack);
                    if (meta == Forms.MAX_META) meta = 0;
                    // NEI lists some stacks more than once, with different NBT; each item and meta is read once.
                    if (!stacks.add(Forms.registryName(item) + "@" + meta)) continue;
                    record = record(item, meta, samples, skipped);
                    if (record == null) continue;
                    Json.Obj block = (Json.Obj) record.get("block");
                    if (!written.add(block.get("r") + "@" + block.get("m"))) {
                        skipped.add("the item form of a block already written");
                        continue;
                    }
                } catch (Throwable t) {
                    rethrowFatal(t);
                    skipped.threw(t);
                    continue;
                }
                sink.write(record);
            }
        } finally {
            skipped.note(sink);
        }
    }

    /** The record of the block {@code item} places at {@code meta}, or {@code null} with the reason counted. */
    private Json.Obj record(Item item, int meta, Map<String, Sample> samples, Skips skipped) {
        if (meta < 0 || meta > 15) {
            skipped.add("an item meta outside 0-15");
            return null;
        }
        Block block = Block.getBlockFromItem(item);
        if (block == null) {
            skipped.add("no block behind its ItemBlock");
            return null;
        }
        if (!block.isOpaqueCube() || !block.renderAsNormalBlock()) {
            skipped.add("a shape that is not an opaque full cube");
            return null;
        }
        if (block.hasTileEntity(meta)) {
            skipped.add("a tile entity");
            return null;
        }
        if (item.getMetadata(meta) != meta) {
            skipped.add("an item meta that places another block meta");
            return null;
        }
        if (block.getRenderColor(meta) != 0xFFFFFF) {
            skipped.add("a colour tint");
            return null;
        }
        String form = Forms.registryName(Item.getItemFromBlock(block));
        if (form == null) {
            skipped.add("no item form");
            return null;
        }
        int formMeta = block.damageDropped(meta);
        if (formMeta < 0 || formMeta > Forms.MAX_META) {
            skipped.add("an item form meta outside 0-32767");
            return null;
        }
        int light = block.getLightValue();
        if (light < 0 || light > 15) {
            skipped.add("a light value outside 0-15");
            return null;
        }
        Sample side = sample(block.getIcon(SIDE, meta), samples);
        if (side.colour == TextureColour.NONE) {
            skipped.add("a side " + side.gap);
            return null;
        }
        Sample top = sample(block.getIcon(TOP, meta), samples);
        Json.Obj record = Json.obj()
            .put("block", Json.obj().put("r", form).put("m", Integer.valueOf(formMeta)))
            .put("color", Integer.valueOf(side.colour));
        if (top.colour != TextureColour.NONE && top.colour != side.colour) record.put("top", Integer.valueOf(top.colour));
        record.put("texture", side.texture);
        if (top.colour != TextureColour.NONE && !top.texture.equals(side.texture)) record.put("textureTop", top.texture);
        return record
            .put("falls", Boolean.valueOf(block instanceof BlockFalling))
            .put("light", Integer.valueOf(light));
    }

    /** A texture with its colour, or with why it has none. */
    private static final class Sample {

        /** {@code <domain>:<path>}, or {@code null} for an icon without a name. */
        final String texture;
        final int colour;
        /** Why there is no colour, completing "a side …". */
        final String gap;

        Sample(String texture, int colour, String gap) {
            this.texture = texture;
            this.colour = colour;
            this.gap = gap;
        }
    }

    private static final Sample NO_ICON = new Sample(null, TextureColour.NONE, "icon without a name");

    /** The sample of {@code icon}'s texture, read once per icon name. */
    private Sample sample(IIcon icon, Map<String, Sample> samples) {
        String iconName = icon == null ? null : icon.getIconName();
        if (iconName == null) return NO_ICON;
        Sample known = samples.get(iconName);
        if (known != null) return known;
        // TextureMap's own resolution: the domain before a colon (lowercased, "minecraft" without one), the
        // path after it, under textures/blocks/.
        ResourceLocation name = new ResourceLocation(iconName);
        String texture = name.getResourceDomain() + ":" + name.getResourcePath();
        ResourceLocation file = new ResourceLocation(name.getResourceDomain(),
            "textures/blocks/" + name.getResourcePath() + ".png");
        Sample sample;
        try {
            BufferedImage image = read(file);
            if (image == null) {
                sample = gap(texture, "texture that ImageIO cannot decode", file);
            } else {
                int width = image.getWidth(), height = image.getHeight();
                int colour = TextureColour.average(image.getRGB(0, 0, width, height, null, 0, width), width, height);
                sample = colour == TextureColour.NONE ? new Sample(texture, colour, "texture that is less than half opaque")
                    : new Sample(texture, colour, null);
            }
        } catch (FileNotFoundException e) {
            sample = gap(texture, "texture file that is not in the loaded resources", file);
        } catch (IOException e) {
            sample = gap(texture, "texture file that cannot be read (" + e.getClass().getName() + ")", file);
        } catch (RuntimeException e) {
            sample = gap(texture, "texture whose reading threw " + e.getClass().getName(), file);
        }
        samples.put(iconName, sample);
        return sample;
    }

    private Sample gap(String texture, String gap, ResourceLocation file) {
        if (logged++ < LOGGED) Run.LOG.warn("almanac: blocks: no colour for {}: a {}", file, gap);
        return new Sample(texture, TextureColour.NONE, gap);
    }

    private static BufferedImage read(ResourceLocation file) throws IOException {
        InputStream in = Minecraft.getMinecraft().getResourceManager().getResource(file).getInputStream();
        try {
            return ImageIO.read(in);
        } finally {
            in.close();
        }
    }

    private static void rethrowFatal(Throwable t) {
        if (t instanceof LimitReached) throw (LimitReached) t;
        if (t instanceof VirtualMachineError) throw (VirtualMachineError) t;
    }
}
