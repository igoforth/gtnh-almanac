package io.github.igoforth.almanac.client.tooltips;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;

import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiScreen;
import net.minecraft.client.gui.ScaledResolution;
import net.minecraft.client.gui.inventory.GuiContainer;
import net.minecraft.client.gui.inventory.GuiInventory;
import net.minecraft.inventory.Slot;
import net.minecraft.item.ItemStack;

import org.lwjgl.input.Keyboard;
import org.lwjgl.input.Mouse;

import codechicken.nei.guihook.GuiContainerManager;
import codechicken.nei.guihook.IContainerObjectHandler;
import io.github.igoforth.almanac.reflect.Reflect;
import io.github.igoforth.almanac.run.Run;

/**
 * Puts the game where a player is who reads a tooltip: the inventory screen open, the mouse resting on a slot, a
 * chosen stack under it, chosen keys held. Ported from alu's {@code Hover}. Nothing goes to the server and no real
 * input is made. NEI asks its object handlers for the stack under the mouse, and this one answers with the chosen
 * stack, the way NEI's own item panel does. The mouse position and the held keys are swapped where the game reads
 * them, for as long as one job on the client thread lasts. Every mod that builds a tooltip then sees what it sees for
 * a player.
 * <p>
 * Keys and the mouse are read from lwjgl3ify's SDL state when that mod is installed ({@code org.lwjglx.input}, with
 * forwarders under {@code org.lwjgl.input}; checked against lwjgl3ify 3.1.0, 2026-12-20), and from LWJGL 2's own
 * buffers otherwise. Everything this changes is put back by {@link #release}, {@link #mouseBack} and
 * {@link #close}.
 * <p>
 * Client thread only, apart from the constructor, which only looks members up.
 */
final class Hover implements IContainerObjectHandler {

    private final Minecraft mc = Minecraft.getMinecraft();
    /** The screen before {@link #open}, and the one opening the inventory brought up; {@link #close} swaps back. */
    private GuiScreen previous;
    private GuiScreen shown;
    private GuiContainer screen;
    private boolean opened;
    private boolean registered;
    private ItemStack stack;

    // lwjgl3ify 3.x (SDL): key state is a buffer SDL hands over, behind a public field, indexed by SDL scancode.
    private Field sdlKeys;
    private Method sdlScancode;
    private Object sdlBefore;
    private boolean sdlSwapped;
    private ByteBuffer pretend;
    // lwjgl3ify 1.x/2.x (GLFW on X11): Keyboard.isKeyDown calls GLFW.glfwGetKey directly, so we deliver synthetic
    // X11 KeyPress/KeyRelease events to the GLFW window and poll GLFW so window->keys[] updates in place.
    private GlfwX11Keys glfwKeys;
    // LWJGL 2: a buffer of its own, indexed by LWJGL key code, whose contents are swapped.
    private ByteBuffer lwjglKeys;
    private byte[] lwjglBefore;
    /** Why no key can be held here, or {@code null} when one can. */
    private String noKeys;
    private boolean holdFailed;

    // The mouse position fields: x, y, and lwjgl3ify's latestX, latestY.
    private final Field[] mouse = new Field[4];
    private final int[] mouseBefore = new int[4];
    private boolean mouseMoved;
    private boolean aimFailed;

    Hover() {
        try {
            Class<?> keyboard = Class.forName("org.lwjglx.input.Keyboard");
            sdlKeys = keyboard.getField("sdlKeyPressedArray");
            sdlScancode = Class.forName("org.lwjglx.input.KeyCodes").getMethod("lwjglToSdlScancode", int.class);
        } catch (Throwable notSdl) {
            Capture.rethrowFatal(notSdl);
            sdlKeys = null;
            sdlScancode = null;
            glfwKeys = GlfwX11Keys.probe();
            if (glfwKeys == null) {
                try {
                    lwjglKeys = (ByteBuffer) Reflect.get(
                        Reflect.field(Class.forName("org.lwjgl.input.Keyboard"), "keyDownBuffer"), null);
                } catch (Throwable t) {
                    Capture.rethrowFatal(t);
                    noKeys = "neither lwjgl3ify's Keyboard.sdlKeyPressedArray, GLFW/X11 nor LWJGL 2's "
                        + "Keyboard.keyDownBuffer is there (" + t + ")";
                }
            }
        }
        String[] names = { "x", "y", "latestX", "latestY" };
        for (String owner : new String[] { "org.lwjglx.input.Mouse", "org.lwjgl.input.Mouse" }) {
            try {
                Class<?> c = Class.forName(owner);
                for (int i = 0; i < names.length; i++) {
                    try {
                        mouse[i] = Reflect.field(c, names[i]);
                    } catch (IllegalStateException absent) {
                        mouse[i] = null;
                    }
                }
                if (mouse[0] != null && mouse[1] != null) break;
            } catch (Throwable t) {
                Capture.rethrowFatal(t);
            }
        }
    }

    /**
     * Opens the inventory screen unless a screen with slots is open already, and registers as NEI's object handler.
     *
     * @throws IllegalStateException when there is no player or no screen with slots came up
     */
    void open() {
        previous = mc.currentScreen;
        if (!(previous instanceof GuiContainer)) {
            if (mc.thePlayer == null) throw new IllegalStateException("there is no player, so no inventory to open");
            mc.displayGuiScreen(new GuiInventory(mc.thePlayer));
            opened = true;
            shown = mc.currentScreen;
        }
        if (!(mc.currentScreen instanceof GuiContainer)) {
            throw new IllegalStateException("opening the inventory left the screen at "
                + (mc.currentScreen == null ? "none" : mc.currentScreen.getClass().getName()));
        }
        screen = (GuiContainer) mc.currentScreen;
        if (!registered) {
            GuiContainerManager.addObjectHandler(this);
            registered = true;
        }
    }

    /** Puts everything back: no stack, the real keys and mouse, NEI's handlers, and the screen that was open. */
    void close() {
        stack = null;
        release();
        mouseBack();
        if (registered) {
            GuiContainerManager.objectHandlers.remove(this);
            registered = false;
        }
        // Only when the screen this opened is still up; a screen another mod or the player opened since stays.
        if (opened && mc.currentScreen == shown) mc.displayGuiScreen(previous);
        opened = false;
        shown = null;
        screen = null;
        previous = null;
    }

    GuiContainer screen() {
        return screen;
    }

    /** The stack under the mouse from now on; {@code null} for none. */
    void over(ItemStack s) {
        stack = s;
    }

    /** Rests the mouse on the first hotbar slot; the game works out its own coordinates from the fields set here. */
    void aim() {
        if (screen == null) return;
        try {
            if (mouse[0] == null || mouse[1] == null) throw new IllegalStateException("no Mouse.x and Mouse.y fields");
            Slot slot = null;
            for (Object o : screen.inventorySlots.inventorySlots) {
                Slot s = (Slot) o;
                if (s.inventory == mc.thePlayer.inventory && s.getSlotIndex() == 0) {
                    slot = s;
                    break;
                }
            }
            if (slot == null) throw new IllegalStateException("no hotbar slot on " + screen.getClass().getName());
            int gx = Reflect.getInt(Reflect.field(GuiContainer.class, "guiLeft", "field_147003_i"), screen)
                + slot.xDisplayPosition + 8;
            int gy = Reflect.getInt(Reflect.field(GuiContainer.class, "guiTop", "field_147009_r"), screen)
                + slot.yDisplayPosition + 8;
            ScaledResolution res = new ScaledResolution(mc, mc.displayWidth, mc.displayHeight);
            int sw = res.getScaledWidth(), sh = res.getScaledHeight();
            // The inverse of the game's mouse-to-screen conversion, landing in the middle of a screen pixel.
            int x = (gx * mc.displayWidth + mc.displayWidth / 2) / sw;
            int y = ((sh - 1 - gy) * mc.displayHeight + mc.displayHeight / 2) / sh;
            if (!mouseMoved) {
                for (int i = 0; i < mouse.length; i++) if (mouse[i] != null) mouseBefore[i] = mouse[i].getInt(null);
                mouseMoved = true;
            }
            for (int i = 0; i < mouse.length; i++) if (mouse[i] != null) mouse[i].setInt(null, i % 2 == 0 ? x : y);
        } catch (Throwable t) {
            Capture.rethrowFatal(t);
            if (!aimFailed) {
                aimFailed = true;
                Run.LOG.warn("almanac: tooltips cannot rest the mouse on a slot; NEI handlers that look at the mouse "
                    + "read it where it is", t);
            }
        }
    }

    /** Where the mouse is in the screen's own units, worked out as the game does it. */
    int mouseX() {
        ScaledResolution res = new ScaledResolution(mc, mc.displayWidth, mc.displayHeight);
        return Mouse.getX() * res.getScaledWidth() / mc.displayWidth;
    }

    int mouseY() {
        ScaledResolution res = new ScaledResolution(mc, mc.displayWidth, mc.displayHeight);
        return res.getScaledHeight() - Mouse.getY() * res.getScaledHeight() / mc.displayHeight - 1;
    }

    void mouseBack() {
        if (!mouseMoved) return;
        mouseMoved = false;
        try {
            for (int i = 0; i < mouse.length; i++) if (mouse[i] != null) mouse[i].setInt(null, mouseBefore[i]);
        } catch (Throwable t) {
            Capture.rethrowFatal(t);
            Run.LOG.error("almanac: tooltips cannot put the mouse position back", t);
        }
    }

    /**
     * From now on exactly these keys (LWJGL key codes) are held, whatever the real keyboard does.
     *
     * @return whether they are; the first failure is logged
     */
    boolean hold(int... held) {
        try {
            if (sdlKeys != null) {
                if (!sdlSwapped) {
                    sdlBefore = sdlKeys.get(null);
                    sdlSwapped = true;
                }
                int size = sdlBefore instanceof ByteBuffer ? Math.max(512, ((ByteBuffer) sdlBefore).limit()) : 512;
                if (pretend == null || pretend.capacity() < size) pretend = ByteBuffer.allocate(size);
                for (int i = 0; i < pretend.capacity(); i++) pretend.put(i, (byte) 0);
                for (int key : held) {
                    int at = ((Integer) sdlScancode.invoke(null, Integer.valueOf(key))).intValue();
                    if (at > 0 && at < size) pretend.put(at, (byte) 1);
                }
                sdlKeys.set(null, pretend);
                return true;
            }
            if (glfwKeys != null) {
                glfwKeys.hold(held);
                return true;
            }
            if (lwjglKeys != null) {
                if (lwjglBefore == null) {
                    lwjglBefore = new byte[lwjglKeys.capacity()];
                    for (int i = 0; i < lwjglBefore.length; i++) lwjglBefore[i] = lwjglKeys.get(i);
                }
                for (int i = 0; i < lwjglKeys.capacity(); i++) lwjglKeys.put(i, (byte) 0);
                for (int key : held) if (key > 0 && key < lwjglKeys.capacity()) lwjglKeys.put(key, (byte) 1);
                return true;
            }
            // Nothing to swap: holding no key is what the real keyboard does in an unattended client.
            return held.length == 0;
        } catch (Throwable t) {
            Capture.rethrowFatal(t);
            if (!holdFailed) {
                holdFailed = true;
                Run.LOG.error("almanac: tooltips cannot hold a key", t);
            }
            return false;
        }
    }

    /** Hands the keyboard back to the real keys. */
    void release() {
        try {
            if (sdlSwapped) {
                sdlKeys.set(null, sdlBefore);
                sdlSwapped = false;
                sdlBefore = null;
            }
            if (glfwKeys != null) {
                glfwKeys.releaseAll();
            }
            if (lwjglBefore != null) {
                for (int i = 0; i < lwjglBefore.length; i++) lwjglKeys.put(i, lwjglBefore[i]);
                lwjglBefore = null;
            }
        } catch (Throwable t) {
            Capture.rethrowFatal(t);
            Run.LOG.error("almanac: tooltips cannot put the keyboard state back", t);
        }
    }

    /**
     * Whether holding keys this way is what the game sees: Shift and Ctrl read as held while they are, and not after.
     *
     * @return {@code null} when it works, otherwise why not
     */
    String keysFail() {
        if (noKeys != null) return noKeys;
        try {
            if (!hold(Keyboard.KEY_LSHIFT)) return "holding Shift threw";
            boolean shift = GuiScreen.isShiftKeyDown() && !GuiScreen.isCtrlKeyDown();
            if (!hold(Capture.CTRL)) return "holding Ctrl threw";
            boolean ctrl = GuiScreen.isCtrlKeyDown() && !GuiScreen.isShiftKeyDown();
            if (!hold()) return "letting go of every key threw";
            boolean none = !GuiScreen.isShiftKeyDown() && !GuiScreen.isCtrlKeyDown();
            if (shift && ctrl && none) return null;
            return "the game did not see the held keys (Shift " + shift + ", Ctrl " + ctrl + ", none " + none + ")";
        } catch (Throwable t) {
            Capture.rethrowFatal(t);
            return "reading the held keys threw " + t;
        } finally {
            release();
        }
    }

    // ---- what NEI asks its object handlers --------------------------------------------------------------------

    @Override
    public void guiTick(GuiContainer gui) {}

    @Override
    public void refresh(GuiContainer gui) {}

    @Override
    public void load(GuiContainer gui) {}

    @Override
    public ItemStack getStackUnderMouse(GuiContainer gui, int mousex, int mousey) {
        return gui == screen ? stack : null;
    }

    @Override
    public boolean objectUnderMouse(GuiContainer gui, int mousex, int mousey) {
        return false;
    }

    @Override
    public boolean shouldShowTooltip(GuiContainer gui) {
        return true;
    }

    /**
     * Synthetic key holds for lwjgl3ify 1.x/2.x (GTNH 2.4.0–2.8.4), where {@code org.lwjglx.input.Keyboard.isKeyDown}
     * calls {@code GLFW.glfwGetKey} directly with no Java key-state buffer. Sends X11 {@code KeyPress}/{@code
     * KeyRelease} events to GLFW's X11 window through LWJGL 3's {@code X11.XSendEvent} and polls GLFW until
     * {@code glfwGetKey} reflects the requested state.
     */
    private static final class GlfwX11Keys {

        private final Method displayWindow;
        private final Method lwjglToGlfw;
        private final Method glfwGetKeyScancode;
        private final Method glfwGetKey;
        private final Method glfwPollEvents;
        private final Method getX11Display;
        private final Method getX11Window;
        private final Method xSendEvent;
        private final Method xEventXkey;
        private final Method xkeyType;
        private final Method xkeyDisplay;
        private final Method xkeyWindow;
        private final Method xkeyKeycode;
        private final Method xkeySameScreen;
        private final int keyPress;
        private final int keyRelease;
        private final long keyPressMask;
        private final long keyReleaseMask;
        private final int glfwPress;
        private final Object xEvent;
        private final java.util.Set<Integer> held = new java.util.LinkedHashSet<Integer>();

        private GlfwX11Keys() throws Exception {
            displayWindow = Class.forName("org.lwjglx.opengl.Display").getMethod("getWindow");
            lwjglToGlfw = Class.forName("org.lwjglx.input.KeyCodes").getMethod("lwjglToGlfw", int.class);
            Class<?> glfw = Class.forName("org.lwjgl.glfw.GLFW");
            glfwGetKeyScancode = glfw.getMethod("glfwGetKeyScancode", int.class);
            glfwGetKey = glfw.getMethod("glfwGetKey", long.class, int.class);
            glfwPollEvents = glfw.getMethod("glfwPollEvents");
            glfwPress = glfw.getField("GLFW_PRESS").getInt(null);
            Class<?> nativeX11 = Class.forName("org.lwjgl.glfw.GLFWNativeX11");
            getX11Display = nativeX11.getMethod("glfwGetX11Display");
            getX11Window = nativeX11.getMethod("glfwGetX11Window", long.class);
            Class<?> x11 = Class.forName("org.lwjgl.system.linux.X11");
            Class<?> xEventClass = Class.forName("org.lwjgl.system.linux.XEvent");
            Class<?> xKeyEventClass = Class.forName("org.lwjgl.system.linux.XKeyEvent");
            xSendEvent = x11.getMethod("XSendEvent", long.class, long.class, boolean.class, long.class, xEventClass);
            keyPress = x11.getField("KeyPress").getInt(null);
            keyRelease = x11.getField("KeyRelease").getInt(null);
            keyPressMask = x11.getField("KeyPressMask").getInt(null);
            keyReleaseMask = x11.getField("KeyReleaseMask").getInt(null);
            int sizeOf = xEventClass.getField("SIZEOF").getInt(null);
            xEvent = xEventClass.getConstructor(ByteBuffer.class).newInstance(ByteBuffer.allocateDirect(sizeOf));
            xEventXkey = xEventClass.getMethod("xkey");
            xkeyType = xKeyEventClass.getMethod("type", int.class);
            xkeyDisplay = xKeyEventClass.getMethod("display", long.class);
            xkeyWindow = xKeyEventClass.getMethod("window", long.class);
            xkeyKeycode = xKeyEventClass.getMethod("keycode", int.class);
            xkeySameScreen = xKeyEventClass.getMethod("same_screen", boolean.class);
        }

        static GlfwX11Keys probe() {
            try {
                return new GlfwX11Keys();
            } catch (Throwable absent) {
                Capture.rethrowFatal(absent);
                return null;
            }
        }

        void hold(int... keys) throws Exception {
            java.util.Set<Integer> want = new java.util.LinkedHashSet<Integer>();
            for (int k : keys) want.add(Integer.valueOf(k));
            if (want.equals(held)) return;
            long glfwWin = ((Long) displayWindow.invoke(null)).longValue();
            if (glfwWin == 0L) throw new IllegalStateException("GLFW window handle is 0");
            long xDisplay = ((Long) getX11Display.invoke(null)).longValue();
            long xWindow = ((Long) getX11Window.invoke(null, Long.valueOf(glfwWin))).longValue();
            if (xDisplay == 0L || xWindow == 0L) throw new IllegalStateException("no X11 display or window");
            java.util.List<int[]> expected = new java.util.ArrayList<int[]>();
            for (Integer k : new java.util.ArrayList<Integer>(held)) {
                if (!want.contains(k)) {
                    int gk = send(xDisplay, xWindow, k.intValue(), false);
                    if (gk >= 0) expected.add(new int[] { gk, 0 });
                    held.remove(k);
                }
            }
            for (Integer k : want) {
                if (!held.contains(k)) {
                    int gk = send(xDisplay, xWindow, k.intValue(), true);
                    if (gk >= 0) expected.add(new int[] { gk, 1 });
                    held.add(k);
                }
            }
            if (expected.isEmpty()) return;
            // Poll GLFW until the X server echoes every sent event back onto the display socket.
            long deadline = System.nanoTime() + 50_000_000L;
            while (true) {
                glfwPollEvents.invoke(null);
                boolean matched = true;
                for (int[] e : expected) {
                    boolean down = ((Integer) glfwGetKey.invoke(null, Long.valueOf(glfwWin), Integer.valueOf(e[0])))
                        .intValue() == glfwPress;
                    if (down != (e[1] == 1)) {
                        matched = false;
                        break;
                    }
                }
                if (matched || System.nanoTime() > deadline) break;
                Thread.yield();
            }
        }

        void releaseAll() throws Exception {
            if (!held.isEmpty()) hold();
        }

        private int send(long xDisplay, long xWindow, int lwjglKey, boolean press) throws Exception {
            int glfwKey = ((Integer) lwjglToGlfw.invoke(null, Integer.valueOf(lwjglKey))).intValue();
            if (glfwKey < 0) return -1;
            int scancode = ((Integer) glfwGetKeyScancode.invoke(null, Integer.valueOf(glfwKey))).intValue();
            if (scancode <= 0) return -1;
            Object xkey = xEventXkey.invoke(xEvent);
            xkeyType.invoke(xkey, Integer.valueOf(press ? keyPress : keyRelease));
            xkeyDisplay.invoke(xkey, Long.valueOf(xDisplay));
            xkeyWindow.invoke(xkey, Long.valueOf(xWindow));
            xkeyKeycode.invoke(xkey, Integer.valueOf(scancode));
            xkeySameScreen.invoke(xkey, Boolean.TRUE);
            xSendEvent.invoke(null, Long.valueOf(xDisplay), Long.valueOf(xWindow), Boolean.FALSE,
                Long.valueOf(press ? keyPressMask : keyReleaseMask), xEvent);
            return glfwKey;
        }
    }
}
