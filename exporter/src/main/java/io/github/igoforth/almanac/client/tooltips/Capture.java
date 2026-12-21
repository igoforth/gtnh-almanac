package io.github.igoforth.almanac.client.tooltips;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.inventory.GuiContainer;
import net.minecraft.item.ItemStack;
import net.minecraftforge.event.ForgeEventFactory;

import org.lwjgl.input.Keyboard;

import codechicken.nei.guihook.GuiContainerManager;
import codechicken.nei.guihook.IContainerTooltipHandler;
import cpw.mods.fml.common.ModContainer;
import cpw.mods.fml.common.registry.GameData;
import io.github.igoforth.almanac.client.NeiList;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.LimitReached;
import io.github.igoforth.almanac.reflect.Reflect;
import io.github.igoforth.almanac.run.Run;

/**
 * The client-thread half of {@link Tooltips}, ported from alu's {@code TooltipExport}: reads the tooltip of each stack
 * in the state {@link Hover} sets up, with no key held, with Shift and with Ctrl. Through ChromaticTooltips when a
 * {@link Layout} is given, otherwise from the list the game and NEI build, as NEI's {@code renderToolTips} does.
 */
final class Capture {

    /** What Ctrl is to the game: {@code GuiScreen.isCtrlKeyDown()} reads the Command keys on a Mac. */
    static final int[] CTRL = Minecraft.isRunningOnMac
        ? new int[] { Keyboard.KEY_LCONTROL, Keyboard.KEY_LMETA }
        : new int[] { Keyboard.KEY_LCONTROL };

    /** What one stack gave. */
    static final class Reading {

        List<String> plain;
        List<String> shift;
        List<String> ctrl;
        /** The view whose reading threw ({@code "no key held"}, {@code "Shift held"}, {@code "Ctrl held"}). */
        String failedView;
        /** What that reading threw; the stack gets no record. */
        Throwable failure;
        /** What the item's own tooltip code threw; the game shows the lines built before it, and so does the record. */
        Throwable ownFault;
        long nanos;
    }

    /** What one visit to the client thread read: a prefix of the stacks it was given. */
    static final class Batch {

        final List<Reading> readings = new ArrayList<Reading>();
        /** Parts that are drawn and have no text, by component class. */
        final Map<String, Integer> drawn = new TreeMap<String, Integer>();
    }

    private final Minecraft mc = Minecraft.getMinecraft();
    private final Hover hover;
    private final Layout layout;
    /** NEI's {@code applyItemCountDetails}: the Shift line for big stacks and fluid amounts, in NEIs that have it. */
    private final Method countDetails;
    /** GuideNH's {@code OpenGuideHotkey.newTick}, when that mod is installed with it. */
    private final Field guideTick;
    /** Why GuideNH is installed but cannot be told about ticks, or {@code null}. */
    final String guideProblem;
    /** The NEI index of the stack being read, or -1; for the report when the client thread hangs. */
    volatile int current = -1;

    /** @param layout ChromaticTooltips, or {@code null} to read the game's and NEI's list */
    Capture(Hover hover, Layout layout) {
        this.hover = hover;
        this.layout = layout;
        Method count = null;
        if (layout == null) {
            try {
                count = Reflect.method(GuiContainerManager.class, new Class<?>[] { List.class, ItemStack.class },
                    "applyItemCountDetails");
            } catch (IllegalStateException olderNei) {
                count = null;
            }
        }
        countDetails = count;
        Field tick = null;
        String problem = null;
        Class<?> hotkey = null;
        try {
            hotkey = Class.forName("com.hfstudio.guidenh.client.hotkey.OpenGuideHotkey");
        } catch (ClassNotFoundException absent) {
            hotkey = null;
        }
        if (hotkey != null) {
            try {
                tick = hotkey.getField("newTick");
                if (tick.getType() != boolean.class) throw new NoSuchFieldException("newTick is a " + tick.getType());
            } catch (Throwable t) {
                rethrowFatal(t);
                tick = null;
                problem = "GuideNH is installed but OpenGuideHotkey.newTick is not a public boolean (" + t
                    + "), so its guide hint may follow the first stack of each batch";
                Run.LOG.warn("almanac: tooltips: {}", problem);
            }
        }
        guideTick = tick;
        guideProblem = problem;
    }

    /** Rethrows what no catch-all may keep: a run's time limit and the JVM's own failures. */
    static void rethrowFatal(Throwable t) {
        if (t instanceof LimitReached) throw (LimitReached) t;
        if (t instanceof VirtualMachineError) throw (VirtualMachineError) t;
    }

    /**
     * Reads the stacks in order until all are read or {@code budgetNanos} of client-thread time is spent, so that one
     * visit never holds the game for long. At least one stack is read.
     *
     * @param keys whether to read the Shift and Ctrl views
     * @param fast whether the stacks share one game tick, so that what mods renew only on a new tick is renewed here
     */
    Batch read(List<NeiList.Entry> entries, boolean keys, boolean fast, long budgetNanos) {
        long start = System.nanoTime();
        Batch out = new Batch();
        hover.aim();
        try {
            for (NeiList.Entry entry : entries) {
                if (!out.readings.isEmpty() && System.nanoTime() - start > budgetNanos) break;
                current = entry.index;
                out.readings.add(read(entry.stack, keys, fast, out.drawn));
            }
        } finally {
            current = -1;
            hover.over(null);
            hover.release();
            hover.mouseBack();
        }
        return out;
    }

    private Reading read(ItemStack listed, boolean keys, boolean fast, Map<String, Integer> drawn) {
        long start = System.nanoTime();
        Reading r = new Reading();
        String view = "no key held";
        try {
            // A copy, so that a mod writing into the stack it is shown leaves NEI's list alone.
            ItemStack stack = listed.copy();
            hover.over(stack);
            if (!hover.hold()) throw new IllegalStateException("the keys could not be let go");
            if (fast) nextTick();
            r.ownFault = ownFault(stack);
            r.plain = body(stack, false, drawn);
            if (keys) {
                view = "Shift held";
                if (!hover.hold(Keyboard.KEY_LSHIFT)) throw new IllegalStateException("Shift could not be held");
                r.shift = body(stack, false, drawn);
                view = "Ctrl held";
                if (!hover.hold(CTRL)) throw new IllegalStateException("Ctrl could not be held");
                r.ctrl = body(stack, true, drawn);
            }
        } catch (Throwable t) {
            Throwable cause = unwrap(t);
            rethrowFatal(cause);
            r.failedView = view;
            r.failure = cause;
        } finally {
            hover.hold();
            r.nanos = System.nanoTime() - start;
        }
        return r;
    }

    private List<String> body(ItemStack stack, boolean ctrl, Map<String, Integer> drawn) throws Exception {
        if (layout != null) return TooltipText.body(layout.sections(stack, drawn), ctrl);
        List<String> listed = listed(stack);
        int lines = TooltipText.drawnLines(listed);
        for (int i = 0; i < lines; i++) Layout.count(drawn, Layout.NEI_DRAWN);
        return TooltipText.listed(listed, modName(stack));
    }

    /**
     * Without ChromaticTooltips: the list NEI's {@code renderToolTips} draws for the stack under the mouse, before its
     * key hints and second name are added. The game's tooltip and NEI's name handlers, NEI's count line, then the
     * screen's tooltip handlers.
     */
    private List<String> listed(ItemStack stack) throws Exception {
        GuiContainer gui = hover.screen();
        List<String> list = GuiContainerManager.itemDisplayNameMultiline(stack, gui, true);
        if (countDetails != null) countDetails.invoke(null, list, stack);
        GuiContainerManager manager = GuiContainerManager.getManager();
        if (manager != null && gui != null) {
            int x = hover.mouseX(), y = hover.mouseY();
            for (IContainerTooltipHandler h : new ArrayList<IContainerTooltipHandler>(manager.instanceTooltipHandlers)) {
                list = h.handleItemTooltip(gui, stack, x, y, list);
            }
        }
        return list;
    }

    /**
     * The name Waila gives the stack's mod, by the same deprecated lookup as its {@code ModIdentification
     * .nameFromStack}, or {@code null}.
     */
    @SuppressWarnings("deprecation")
    private static String modName(ItemStack stack) {
        try {
            String name = Forms.registryName(stack.getItem());
            if (name == null) return null;
            ModContainer owner = GameData.findModOwner(name);
            return owner == null ? "Minecraft" : owner.getName();
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * The item's own lines and Forge's tooltip event once more, only to hear what goes wrong in them: the game (and
     * ChromaticTooltips) shows what was built before a throw and says nothing, and so does everything built on it.
     */
    private Throwable ownFault(ItemStack stack) {
        try {
            List<String> list = new ArrayList<String>();
            list.add("");
            ItemStack copy = stack.copy();
            boolean advanced = mc.gameSettings.advancedItemTooltips;
            copy.getItem().addInformation(copy, mc.thePlayer, list, advanced);
            ForgeEventFactory.onItemTooltip(copy, mc.thePlayer, list, advanced);
            return null;
        } catch (Throwable t) {
            rethrowFatal(t);
            return t;
        }
    }

    /**
     * Puts a game tick where a player's mouse move would have one. Within one visit to the client thread no tick goes
     * by, however many stacks are read, and GuideNH finds the guide page of the stack under the mouse only on the
     * first tooltip after a tick; left alone, every stack of a batch would get the first one's hint. This is the one
     * such case known; {@link Tooltips} re-reads a sample a tick apart to catch others.
     */
    private void nextTick() {
        if (guideTick == null) return;
        try {
            guideTick.setBoolean(null, true);
        } catch (IllegalAccessException e) {
            throw new IllegalStateException(e);
        }
    }

    static Throwable unwrap(Throwable t) {
        while (t instanceof InvocationTargetException && t.getCause() != null) t = t.getCause();
        return t;
    }
}
