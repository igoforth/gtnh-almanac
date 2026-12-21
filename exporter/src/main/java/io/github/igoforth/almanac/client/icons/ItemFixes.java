package io.github.igoforth.almanac.client.icons;

import java.lang.reflect.AccessibleObject;
import java.lang.reflect.Array;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;

import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.util.EnumChatFormatting;

import io.github.igoforth.almanac.out.Forms;

/**
 * What the oracle's two render fixes ask of an item, by reflection (GregTech and its addons are not on the compile
 * classpath). Called on the client thread, next to the drawing.
 */
final class ItemFixes {

    /** The base key of a cell: IC2's empty cell. */
    static final String CELL = "cell";
    /** The base key prefix of a capsule: the capsule item's meta 0, keyed by registry name. */
    static final String CAPSULE = "capsule:";
    static final String EMPTY_CELL = "IC2:itemCellEmpty";
    /** The mods whose cells and capsules the oracle found drawn without their container. */
    private static final String[] CONTAINER_MODS = {"gregtech:", "IC2:", "miscutils:", "bartworks:"};

    /** Per item class, where its GregTech material colour comes from, in the oracle's search order. */
    private static final ConcurrentHashMap<Class<?>, List<AccessibleObject>> COLOUR_SOURCES =
        new ConcurrentHashMap<Class<?>, List<AccessibleObject>>();

    private ItemFixes() {}

    /**
     * The stack's GregTech material colour as {@code 0xRRGGBB}, or -1. Searched as the oracle searches, from the
     * item's class up: a method {@code getRGBa(ItemStack)} or {@code getRGBA(ItemStack)} returning a channel array,
     * then a field {@code mRGBa} holding one channel array per meta. Unlike the oracle, there is no fallback to
     * {@code getColorFromItemStack}: the game's own drawing applies that colour, so a render without it means the
     * item draws without it.
     */
    static int gregtechColour(ItemStack stack) {
        Object item = stack.getItem();
        if (item == null) return -1;
        for (AccessibleObject source : sources(item.getClass())) {
            int colour;
            try {
                if (source instanceof Method) {
                    colour = channels(((Method) source).invoke(item, stack));
                } else {
                    Object table = ((Field) source).get(item);
                    int meta = stack.getItemDamage();
                    colour = table != null && table.getClass().isArray() && meta >= 0 && meta < Array.getLength(table)
                        ? channels(Array.get(table, meta))
                        : -1;
                }
            } catch (InvocationTargetException e) {
                // What the item's own getter threw: a source that breaks for this stack is no source, as in the
                // oracle, unless what broke is the JVM.
                ClientJobs.fatal(e.getCause());
                colour = -1;
            } catch (ReflectiveOperationException | RuntimeException e) {
                colour = -1;
            }
            if (colour >= 0) return colour;
        }
        return -1;
    }

    private static List<AccessibleObject> sources(Class<?> type) {
        List<AccessibleObject> found = COLOUR_SOURCES.get(type);
        if (found != null) return found;
        found = new ArrayList<AccessibleObject>();
        for (Class<?> c = type; c != null; c = c.getSuperclass()) {
            for (String name : new String[] {"getRGBa", "getRGBA"}) {
                try {
                    Method m = c.getDeclaredMethod(name, ItemStack.class);
                    m.setAccessible(true);
                    found.add(m);
                } catch (NoSuchMethodException | RuntimeException ignored) {
                    // not this class
                }
            }
            try {
                Field f = c.getDeclaredField("mRGBa");
                f.setAccessible(true);
                found.add(f);
            } catch (NoSuchFieldException | RuntimeException ignored) {
                // not this class
            }
        }
        COLOUR_SOURCES.putIfAbsent(type, found);
        return found;
    }

    /** {@code 0xRRGGBB} from an array of at least three numbers, each clamped to 0–255; -1 for anything else. */
    static int channels(Object value) {
        if (value == null || !value.getClass().isArray() || Array.getLength(value) < 3) return -1;
        int r = channel(Array.get(value, 0)), g = channel(Array.get(value, 1)), b = channel(Array.get(value, 2));
        if (r < 0 || g < 0 || b < 0) return -1;
        return (r << 16) | (g << 8) | b;
    }

    private static int channel(Object value) {
        if (!(value instanceof Number)) return -1;
        return Math.max(0, Math.min(255, ((Number) value).intValue()));
    }

    /**
     * The key of the empty container the oracle draws this stack over, or null: {@link #CELL} for a filled cell,
     * {@code capsule:<registry>} for a filled capsule, of GregTech, IC2, GT++ or BartWorks, told by the English
     * display name as the oracle tells it. The icon collectors run only in en_US runs ({@code --verify-locale} runs
     * export names and tooltips only, DESIGN §12.5).
     */
    static String containerBase(ItemStack stack) {
        String name = EnumChatFormatting.getTextWithoutFormattingCodes(stack.getDisplayName());
        if (name == null) return null;
        name = name.trim();
        boolean cell = name.endsWith(" Cell") && !"Empty Cell".equals(name);
        boolean capsule = name.endsWith(" Capsule") && !"Empty Capsule".equals(name);
        if (!cell && !capsule) return null;
        String registry = Forms.registryName(stack.getItem());
        if (registry == null || !fromContainerMod(registry)) return null;
        return capsule ? CAPSULE + registry : CELL;
    }

    private static boolean fromContainerMod(String registry) {
        for (String prefix : CONTAINER_MODS) {
            if (registry.startsWith(prefix)) return true;
        }
        return false;
    }

    /** The stack a base key stands for, or null when its item is not registered in this game. */
    static ItemStack baseStack(String key) {
        String registry = key.startsWith(CAPSULE) ? key.substring(CAPSULE.length()) : EMPTY_CELL;
        Object item = Item.itemRegistry.getObject(registry);
        return item instanceof Item ? new ItemStack((Item) item, 1, 0) : null;
    }
}
