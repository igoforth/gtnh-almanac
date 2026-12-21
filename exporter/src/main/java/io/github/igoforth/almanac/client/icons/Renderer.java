package io.github.igoforth.almanac.client.icons;

import java.lang.reflect.Field;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.IntBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.FontRenderer;
import net.minecraft.client.renderer.OpenGlHelper;
import net.minecraft.client.renderer.RenderHelper;
import net.minecraft.client.renderer.Tessellator;
import net.minecraft.client.renderer.entity.RenderItem;
import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.client.renderer.texture.ITextureObject;
import net.minecraft.client.renderer.texture.SimpleTexture;
import net.minecraft.client.renderer.texture.TextureAtlasSprite;
import net.minecraft.client.renderer.texture.TextureManager;
import net.minecraft.client.renderer.texture.TextureMap;
import net.minecraft.client.renderer.texture.TextureUtil;
import net.minecraft.client.shader.Framebuffer;
import net.minecraft.item.ItemStack;
import net.minecraft.util.IIcon;
import net.minecraft.util.ResourceLocation;
import net.minecraftforge.fluids.Fluid;
import net.minecraftforge.fluids.FluidStack;

import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL12;
import org.lwjgl.opengl.GL20;

import io.github.igoforth.almanac.reflect.Reflect;
import io.github.igoforth.almanac.run.Run;

/**
 * Draws icons into an off-screen framebuffer, a batch per visit to the client thread, ported from alu's
 * {@code IconExport} with the GL hygiene of the oracle's {@code ClientItemStackIconRenderer}. Every method except
 * the constructor runs on the client thread.
 * <p>
 * Each icon is drawn the way a slot of an inventory screen draws it ({@code renderItemAndEffectIntoGUI} with the
 * screen's state, the 16 units of a slot filling the cell), once on black and once on white (see {@link Matte}).
 * A renderer that throws part way leaves its GL state behind; in the oracle's RC-2 export every icon after one such
 * came out as a dark silhouette. So:
 * <ul>
 * <li>a batch pushes the attribute, client attribute, texture, projection and modelview stacks and pops them when
 * done, leaves framebuffer 0 bound as the game's loop expects, and remembers the GL switches it found;</li>
 * <li>before each icon, the shader program, those switches, the blend, alpha and depth functions, texture
 * environment and matrix, polygon mode and colour are put back (oracle), then the slot's state is set (alu);</li>
 * <li>after each icon, a display list left compiling is ended, a tessellator left drawing is closed, and either
 * makes the draw an error (alu); the matrix and attribute stacks go back to their depth, whichever way the
 * renderer left them;</li>
 * <li>after a draw that went wrong, the item renderer is replaced and the tessellator's translation cleared, since
 * a renderer that broke off may leave either set.</li>
 * </ul>
 * Two sources of run-to-run noise are held still. The enchantment glint, drawn by time, is swapped for a black
 * texture, which adds nothing (alu). Every animated atlas sprite is uploaded at frame 0 of its texture strip (the
 * frame the atlas is stitched with) at the start of every batch, so an animated texture draws the same picture in
 * every run rather than whichever frame was current.
 */
final class Renderer {

    /** What went wrong with one cell; the record becomes the gap {@code error}. */
    static final class Problem {

        /** How the notes group it: "threw java.lang.NullPointerException", "left the tessellator drawing". */
        final String kind;
        /** For the log: the throwable, its message and where it was thrown. */
        final String detail;

        Problem(String kind, String detail) {
            this.kind = kind;
            this.detail = detail;
        }
    }

    /** One batch: the target as OpenGL read it back (rows from the bottom), and each cell's problem or null. */
    static final class Drawn {

        final int[] pixels;
        final Problem[] problems;

        Drawn(int[] pixels, Problem[] problems) {
            this.pixels = pixels;
            this.problems = problems;
        }
    }

    /** Draws cell {@code k} with its lower-left corner at {@code (x, y)}; returns null when the draw went through. */
    interface Cell {

        Problem draw(int k, int x, int y);
    }

    static final Problem LEFT_DRAWING = new Problem(
        "left the tessellator drawing",
        "the draw returned with the tessellator still drawing");
    static final Problem LEFT_COMPILING = new Problem(
        "left a display list compiling",
        "the draw returned with a display list still being compiled");

    private static final ResourceLocation GLINT = new ResourceLocation("textures/misc/enchanted_item_glint.png");
    private static final ResourceLocation[] ATLASES = {TextureMap.locationBlocksTexture,
        TextureMap.locationItemsTexture};
    /** The switches item drawing touches; each batch remembers them and each icon starts from them (oracle). */
    private static final int[] CAPS = {GL11.GL_BLEND, GL11.GL_ALPHA_TEST, GL11.GL_DEPTH_TEST, GL11.GL_CULL_FACE,
        GL11.GL_LIGHTING, GL11.GL_COLOR_MATERIAL, GL11.GL_FOG, GL11.GL_TEXTURE_2D, GL12.GL_RESCALE_NORMAL,
        GL11.GL_NORMALIZE, GL11.GL_LIGHT0, GL11.GL_LIGHT1, GL11.GL_TEXTURE_GEN_S, GL11.GL_TEXTURE_GEN_T,
        GL11.GL_TEXTURE_GEN_R, GL11.GL_TEXTURE_GEN_Q, GL11.GL_POLYGON_OFFSET_FILL, GL11.GL_STENCIL_TEST};
    private static final int CELL_UNITS = 16;
    /** The amount of the stack a fluid is asked about, a bucket, as NEI and the names collector ask. */
    private static final int FLUID_AMOUNT = 1000;

    /** {@code Tessellator.isDrawing}: private. */
    private static final Field DRAWING = field(
        "a draw that leaves the tessellator drawing goes unnoticed",
        Tessellator.class,
        "isDrawing",
        "field_78415_z");
    /** {@code TextureMap.listAnimatedSprites}: private. */
    private static final Field ANIMATED = field(
        "animated textures are drawn at whichever frame is current",
        TextureMap.class,
        "listAnimatedSprites",
        "field_94258_i");

    final Layout layout;
    private final boolean hidesGlint;
    private final Minecraft mc = Minecraft.getMinecraft();
    private RenderItem items;
    private Framebuffer target;
    private IntBuffer readBack;
    private ITextureObject glintBefore;
    private DynamicTexture noGlint;
    private boolean glintHidden;
    private boolean programs = true;
    private boolean depthsChecked;
    private int textureDepth, modelviewDepth, projectionDepth, attribDepth;

    // The GL state the batch found.
    private final boolean[] caps = new boolean[CAPS.length];
    private boolean lightmapTexture;
    private int blendSrc, blendDst, alphaFunc, depthFunc, shadeModel;
    private float alphaRef;
    private boolean depthMask;

    // Read by the collector between batches.
    private volatile int pinned = -1;
    private volatile int unpinned;
    private volatile String pinFailure;
    private volatile long drawNanos;

    /** @param hidesGlint whether to swap the enchantment glint for black while drawing (items, not fluids) */
    Renderer(int size, boolean hidesGlint) {
        this.layout = new Layout(size);
        this.hidesGlint = hidesGlint;
    }

    /** Animated sprites uploaded at their first frame in the last batch; -1 before any batch or when it failed. */
    int pinned() {
        return pinned;
    }

    /** The most animated sprites one batch could not pin. */
    int unpinned() {
        return unpinned;
    }

    /** Why animated sprites could not be pinned at all, or null. */
    String pinFailure() {
        return pinFailure;
    }

    long drawNanos() {
        return drawNanos;
    }

    /** Draws up to one batch of item stacks; a null stack leaves its cell empty. */
    Drawn drawItems(final ItemStack[] stacks) {
        return batch(stacks.length, new Cell() {

            @Override
            public Problem draw(int k, int x, int y) {
                return stacks[k] == null ? null : drawItem(stacks[k], x, y);
            }
        });
    }

    /**
     * Draws up to one batch of fluids as the oracle does: the fluid's icon ({@code getIcon(stack)}, else
     * {@code getStillIcon()}) from the block atlas, tinted by {@code getColor(stack)}, here filling the cell.
     *
     * @param iconless set for each fluid that has no icon; its cell stays empty
     */
    Drawn drawFluids(Fluid[] fluids, boolean[] iconless) {
        int n = fluids.length;
        final IIcon[] icons = new IIcon[n];
        final int[] colours = new int[n];
        final Problem[] asked = new Problem[n];
        for (int k = 0; k < n; k++) {
            try {
                FluidStack stack = new FluidStack(fluids[k], FLUID_AMOUNT);
                IIcon icon;
                try {
                    icon = fluids[k].getIcon(stack);
                } catch (Throwable t) {
                    ClientJobs.fatal(t);
                    // The oracle's fallback: the still icon serves when the stack-aware getter breaks.
                    icon = null;
                }
                if (icon == null) icon = fluids[k].getStillIcon();
                icons[k] = icon;
                colours[k] = fluids[k].getColor(stack);
                iconless[k] = icon == null;
            } catch (Throwable t) {
                ClientJobs.fatal(t);
                asked[k] = problem(t, "asking for its icon and colour");
            }
        }
        return batch(n, new Cell() {

            @Override
            public Problem draw(int k, int x, int y) {
                if (asked[k] != null) return asked[k];
                return icons[k] == null ? null : drawFluid(icons[k], colours[k], x, y);
            }
        });
    }

    /**
     * Draws {@code count} cells into the target, each on black and on white, and reads the target back. Whatever
     * a cell's draw left on the target when it went wrong is wiped, so its pixels are empty.
     */
    Drawn batch(int count, Cell cell) {
        if (count < 0 || count > layout.capacity) {
            throw new IllegalArgumentException(count + " icons for a batch of " + layout.capacity);
        }
        // Allocated before anything is pushed, so running out of memory here leaves the GL as it was.
        Problem[] problems = new Problem[count];
        int[] pixels = new int[layout.width * layout.height];
        long start = System.nanoTime();
        int program = currentProgram();
        int[] before = new int[4];
        before[1] = GL11.glGetInteger(GL11.GL_PROJECTION_STACK_DEPTH);
        before[2] = GL11.glGetInteger(GL11.GL_MODELVIEW_STACK_DEPTH);
        before[3] = GL11.glGetInteger(GL11.GL_ATTRIB_STACK_DEPTH);
        GL11.glPushAttrib(GL11.GL_ALL_ATTRIB_BITS);
        GL11.glPushClientAttrib(GL11.GL_ALL_CLIENT_ATTRIB_BITS);
        // The texture matrix stack belongs to the active unit, so its push and pop both happen on unit 0; the
        // attribute pop puts the game's active unit back.
        OpenGlHelper.setActiveTexture(OpenGlHelper.defaultTexUnit);
        before[0] = GL11.glGetInteger(GL11.GL_TEXTURE_STACK_DEPTH);
        GL11.glMatrixMode(GL11.GL_TEXTURE);
        GL11.glPushMatrix();
        GL11.glMatrixMode(GL11.GL_PROJECTION);
        GL11.glPushMatrix();
        GL11.glMatrixMode(GL11.GL_MODELVIEW);
        GL11.glPushMatrix();
        int[] pushed = depths();
        textureDepth = pushed[0];
        projectionDepth = pushed[1];
        modelviewDepth = pushed[2];
        attribDepth = pushed[3];
        checkDepths(before, pushed);
        try {
            capture();
            if (stillDrawing()) {
                // Left by something before this batch; the oracle resets it before every icon.
                Run.LOG.warn("almanac: icons: the tessellator was still drawing before a batch; resetting it");
                stopDrawing();
            }
            if (target == null) prepare();
            pinAnimations();
            target.bindFramebuffer(false);
            GL11.glColorMask(true, true, true, true);
            GL11.glDepthMask(true);
            GL11.glClearDepth(1.0);
            GL11.glEnable(GL11.GL_SCISSOR_TEST);
            wipe(0, 0, layout.width, layout.half, 0f);
            wipe(0, layout.half, layout.width, layout.half, 1f);
            for (int k = 0; k < count; k++) {
                int x = layout.x(k), y = layout.y(k);
                Problem problem = cell.draw(k, x, y);
                if (problem == null) problem = cell.draw(k, x, y + layout.half);
                if (problem == null) continue;
                problems[k] = problem;
                // A renderer that broke off may leave the item renderer's block renderer or the tessellator's
                // offset set; neither is GL state, so the next icon would inherit it without any error.
                if (items != null) items = new RenderItem();
                Tessellator.instance.setTranslation(0, 0, 0);
                // Whatever got drawn before it broke is not the icon.
                target.bindFramebuffer(false);
                GL11.glColorMask(true, true, true, true);
                GL11.glDepthMask(true);
                GL11.glEnable(GL11.GL_SCISSOR_TEST);
                wipe(x, y, layout.size, layout.size, 0f);
                wipe(x, y + layout.half, layout.size, layout.size, 1f);
            }
            target.bindFramebuffer(false);
            // Tightly packed rows from the origin; the client attribute push puts the game's values back.
            GL11.glPixelStorei(GL11.GL_PACK_ALIGNMENT, 1);
            GL11.glPixelStorei(GL11.GL_PACK_ROW_LENGTH, 0);
            GL11.glPixelStorei(GL11.GL_PACK_SKIP_ROWS, 0);
            GL11.glPixelStorei(GL11.GL_PACK_SKIP_PIXELS, 0);
            GL11.glPixelStorei(GL11.GL_PACK_SWAP_BYTES, GL11.GL_FALSE);
            GL11.glPixelStorei(GL11.GL_PACK_LSB_FIRST, GL11.GL_FALSE);
            readBack.clear();
            GL11.glReadPixels(
                0,
                0,
                layout.width,
                layout.height,
                GL12.GL_BGRA,
                GL12.GL_UNSIGNED_INT_8_8_8_8_REV,
                readBack);
            readBack.get(pixels);
        } finally {
            try {
                tidy();
            } finally {
                OpenGlHelper.setActiveTexture(OpenGlHelper.defaultTexUnit);
                GL11.glMatrixMode(GL11.GL_TEXTURE);
                GL11.glPopMatrix();
                GL11.glMatrixMode(GL11.GL_PROJECTION);
                GL11.glPopMatrix();
                GL11.glMatrixMode(GL11.GL_MODELVIEW);
                GL11.glPopMatrix();
                GL11.glPopClientAttrib();
                GL11.glPopAttrib();
                useProgram(program);
                // Framebuffer 0, also when creating the target failed half way and left its object bound: the
                // game's loop clears the screen before it binds its own framebuffer again.
                if (OpenGlHelper.isFramebufferEnabled()) {
                    OpenGlHelper.func_153171_g(OpenGlHelper.field_153198_e, 0);
                }
                drawNanos += System.nanoTime() - start;
            }
        }
        return new Drawn(pixels, problems);
    }

    /** The texture (of the active unit), projection, modelview and attribute stack depths. */
    private static int[] depths() {
        return new int[] {GL11.glGetInteger(GL11.GL_TEXTURE_STACK_DEPTH),
            GL11.glGetInteger(GL11.GL_PROJECTION_STACK_DEPTH), GL11.glGetInteger(GL11.GL_MODELVIEW_STACK_DEPTH),
            GL11.glGetInteger(GL11.GL_ATTRIB_STACK_DEPTH)};
    }

    /**
     * Logs, once, when the depth queries do not rise by one with the pushes: a GL state manager (Angelica's) may
     * answer them from its own books, and then a renderer's leftover pushes and pops cannot be repaired.
     */
    private void checkDepths(int[] before, int[] after) {
        if (depthsChecked) return;
        depthsChecked = true;
        for (int i = 0; i < before.length; i++) {
            if (after[i] != before[i] + 1) {
                Run.LOG.warn(
                    "almanac: icons: the GL stack depths (texture, projection, modelview, attributes) went from {} to {}"
                        + " across one push each; state a failing renderer leaves on those stacks may not be repaired",
                    Arrays.toString(before),
                    Arrays.toString(after));
                return;
            }
        }
    }

    /** Deletes the target and puts the glint back. Safe to call when nothing was drawn. */
    void release() {
        GL11.glPushAttrib(GL11.GL_ALL_ATTRIB_BITS);
        try {
            if (target != null) target.deleteFramebuffer();
        } finally {
            target = null;
            readBack = null;
            try {
                if (glintHidden) showGlint();
            } finally {
                GL11.glPopAttrib();
            }
        }
    }

    private void prepare() {
        // Without one the drawing would land on the window, which is neither this size nor ours to draw on.
        if (!OpenGlHelper.isFramebufferEnabled()) {
            throw new IllegalStateException(
                "framebuffer objects are off in this game (OpenGlHelper.isFramebufferEnabled() is false), and icons"
                    + " are drawn into one");
        }
        int max = GL11.glGetInteger(GL11.GL_MAX_TEXTURE_SIZE);
        if (layout.width > max || layout.height > max) {
            throw new IllegalStateException(
                "a " + layout.width + "x" + layout.height + " framebuffer is larger than GL_MAX_TEXTURE_SIZE " + max);
        }
        Run.LOG.info(
            "almanac: icons draw with {} (OpenGL {}) into a {}x{} framebuffer, {} cells of {} px per batch",
            GL11.glGetString(GL11.GL_RENDERER),
            GL11.glGetString(GL11.GL_VERSION),
            Integer.valueOf(layout.width),
            Integer.valueOf(layout.height),
            Integer.valueOf(layout.capacity),
            Integer.valueOf(layout.size));
        target = new Framebuffer(layout.width, layout.height, true);
        readBack = ByteBuffer.allocateDirect(layout.width * layout.height * 4)
            .order(ByteOrder.nativeOrder())
            .asIntBuffer();
        items = new RenderItem();
        if (hidesGlint) hideGlint();
    }

    /**
     * The glint is drawn by adding its texture, and adding black adds nothing (alu). The real glint is loaded first,
     * because the game loads it only when it first draws an enchanted item, and an export client may not have.
     */
    private void hideGlint() {
        TextureManager textures = mc.getTextureManager();
        textures.bindTexture(GLINT);
        glintBefore = textures.getTexture(GLINT);
        noGlint = new DynamicTexture(16, 16);
        Arrays.fill(noGlint.getTextureData(), 0xFF000000);
        noGlint.updateDynamicTexture();
        textures.loadTexture(GLINT, noGlint);
        glintHidden = true;
    }

    /**
     * Maps the glint back to its own texture. {@code TextureManager.deleteTexture} would keep the mapping to the
     * deleted black texture, so a glint that was somehow never loaded is loaded fresh instead.
     */
    private void showGlint() {
        glintHidden = false;
        TextureManager textures = mc.getTextureManager();
        textures.loadTexture(GLINT, glintBefore != null ? glintBefore : new SimpleTexture(GLINT));
        noGlint.deleteGlTexture();
    }

    /** Uploads the first frame of every animated sprite of both atlases, as {@code updateAnimation} uploads a frame. */
    private void pinAnimations() {
        if (ANIMATED == null) {
            pinFailure = "TextureMap has no field listAnimatedSprites or field_94258_i";
            return;
        }
        int done = 0, failed = 0;
        try {
            TextureManager textures = mc.getTextureManager();
            for (ResourceLocation atlas : ATLASES) {
                ITextureObject texture = textures.getTexture(atlas);
                if (!(texture instanceof TextureMap)) continue;
                Object sprites = Reflect.get(ANIMATED, texture);
                if (!(sprites instanceof List)) continue;
                GL11.glBindTexture(GL11.GL_TEXTURE_2D, ((TextureMap) texture).getGlTextureId());
                for (Object sprite : new ArrayList<Object>((List<?>) sprites)) {
                    try {
                        TextureAtlasSprite s = (TextureAtlasSprite) sprite;
                        if (s.getFrameCount() == 0) continue;
                        TextureUtil.uploadTextureMipmap(
                            s.getFrameTextureData(0),
                            s.getIconWidth(),
                            s.getIconHeight(),
                            s.getOriginX(),
                            s.getOriginY(),
                            false,
                            false);
                        done++;
                    } catch (Throwable t) {
                        ClientJobs.fatal(t);
                        if (failed++ == 0 && unpinned == 0) {
                            Run.LOG.warn("almanac: icons: cannot pin the animated sprite {} to its first frame", sprite,
                                t);
                        }
                    }
                }
            }
        } catch (Throwable t) {
            ClientJobs.fatal(t);
            if (pinFailure == null) {
                Run.LOG.error("almanac: icons: cannot pin animated textures to their first frame", t);
            }
            pinFailure = problem(t, null).detail;
            pinned = -1;
            return;
        }
        if (failed > unpinned) unpinned = failed;
        pinned = done;
    }

    /** One item stack into one cell, set up as a slot of an inventory screen is (alu's {@code draw}). */
    private Problem drawItem(ItemStack stack, int x, int y) {
        begin(x, y);
        GL11.glEnable(GL11.GL_DEPTH_TEST);
        GL11.glDepthFunc(GL11.GL_LEQUAL);
        GL11.glEnable(GL11.GL_ALPHA_TEST);
        GL11.glAlphaFunc(GL11.GL_GREATER, 0.1f);
        GL11.glDisable(GL11.GL_BLEND);
        OpenGlHelper.glBlendFunc(770, 771, 1, 0);
        GL11.glEnable(GL11.GL_TEXTURE_2D);
        GL11.glEnable(GL11.GL_CULL_FACE);
        GL11.glDisable(GL11.GL_FOG);
        GL11.glShadeModel(GL11.GL_FLAT);
        GL11.glEnable(GL12.GL_RESCALE_NORMAL);
        RenderHelper.enableGUIStandardItemLighting();
        OpenGlHelper.setLightmapTextureCoords(OpenGlHelper.lightmapTexUnit, 240f, 240f);
        GL11.glColor4f(1f, 1f, 1f, 1f);
        Problem problem = null;
        try {
            // The font a container screen passes for the stack (GuiContainer.drawItemStack).
            FontRenderer font = stack.getItem().getFontRenderer(stack);
            if (font == null) font = mc.fontRenderer;
            items.zLevel = 100f;
            items.renderItemAndEffectIntoGUI(font, mc.getTextureManager(), stack, 0, 0);
        } catch (Throwable t) {
            ClientJobs.fatal(t);
            problem = problem(t, null);
        } finally {
            items.zLevel = 0f;
        }
        Problem left = tidy();
        if (problem == null) problem = left;
        return problem;
    }

    /** One fluid into one cell: its icon as a flat quad, tinted by its colour, alpha from the colour when it has one. */
    private Problem drawFluid(IIcon icon, int colour, int x, int y) {
        begin(x, y);
        GL11.glDisable(GL11.GL_DEPTH_TEST);
        GL11.glDisable(GL11.GL_LIGHTING);
        GL11.glDisable(GL11.GL_CULL_FACE);
        GL11.glDisable(GL11.GL_FOG);
        GL11.glEnable(GL11.GL_ALPHA_TEST);
        GL11.glAlphaFunc(GL11.GL_GREATER, 0.1f);
        GL11.glEnable(GL11.GL_BLEND);
        OpenGlHelper.glBlendFunc(770, 771, 1, 0);
        GL11.glEnable(GL11.GL_TEXTURE_2D);
        GL11.glShadeModel(GL11.GL_FLAT);
        Problem problem = null;
        try {
            // Forge keeps every fluid texture on the block atlas (Fluid.getSpriteNumber() is 0).
            mc.getTextureManager().bindTexture(TextureMap.locationBlocksTexture);
            float alpha = ((colour >>> 24) & 255) / 255f;
            if (alpha <= 0f) alpha = 1f;
            GL11.glColor4f(((colour >> 16) & 255) / 255f, ((colour >> 8) & 255) / 255f, (colour & 255) / 255f, alpha);
            Tessellator tessellator = Tessellator.instance;
            tessellator.startDrawingQuads();
            tessellator.addVertexWithUV(0, CELL_UNITS, 0, icon.getMinU(), icon.getMaxV());
            tessellator.addVertexWithUV(CELL_UNITS, CELL_UNITS, 0, icon.getMaxU(), icon.getMaxV());
            tessellator.addVertexWithUV(CELL_UNITS, 0, 0, icon.getMaxU(), icon.getMinV());
            tessellator.addVertexWithUV(0, 0, 0, icon.getMinU(), icon.getMinV());
            tessellator.draw();
        } catch (Throwable t) {
            ClientJobs.fatal(t);
            problem = problem(t, null);
        }
        GL11.glColor4f(1f, 1f, 1f, 1f);
        Problem left = tidy();
        if (problem == null) problem = left;
        return problem;
    }

    /** The target, the cell, the slot's projection, and the state the batch found (oracle's restore). */
    private void begin(int x, int y) {
        target.bindFramebuffer(false);
        restore();
        int size = layout.size;
        GL11.glViewport(x, y, size, size);
        GL11.glEnable(GL11.GL_SCISSOR_TEST);
        GL11.glScissor(x, y, size, size);
        // The game's own screen projection, with the 16 units of a slot filling the cell.
        GL11.glMatrixMode(GL11.GL_PROJECTION);
        GL11.glLoadIdentity();
        GL11.glOrtho(0.0, CELL_UNITS, CELL_UNITS, 0.0, 1000.0, 3000.0);
        GL11.glMatrixMode(GL11.GL_MODELVIEW);
        GL11.glLoadIdentity();
        GL11.glTranslatef(0f, 0f, -2000f);
        GL11.glDepthMask(true);
    }

    /** Remembers the switches and functions the batch found (oracle's {@code saveGlStateOnce}, per batch). */
    private void capture() {
        OpenGlHelper.setActiveTexture(OpenGlHelper.lightmapTexUnit);
        lightmapTexture = GL11.glIsEnabled(GL11.GL_TEXTURE_2D);
        OpenGlHelper.setActiveTexture(OpenGlHelper.defaultTexUnit);
        for (int i = 0; i < CAPS.length; i++) caps[i] = GL11.glIsEnabled(CAPS[i]);
        blendSrc = GL11.glGetInteger(GL11.GL_BLEND_SRC);
        blendDst = GL11.glGetInteger(GL11.GL_BLEND_DST);
        alphaFunc = GL11.glGetInteger(GL11.GL_ALPHA_TEST_FUNC);
        alphaRef = GL11.glGetFloat(GL11.GL_ALPHA_TEST_REF);
        depthFunc = GL11.glGetInteger(GL11.GL_DEPTH_FUNC);
        depthMask = GL11.glGetBoolean(GL11.GL_DEPTH_WRITEMASK);
        shadeModel = GL11.glGetInteger(GL11.GL_SHADE_MODEL);
    }

    /** Back to the state the batch found: shader, texture units, switches, functions, colour (oracle). */
    private void restore() {
        useProgram(0);
        OpenGlHelper.setActiveTexture(OpenGlHelper.lightmapTexUnit);
        enable(GL11.GL_TEXTURE_2D, lightmapTexture);
        OpenGlHelper.setActiveTexture(OpenGlHelper.defaultTexUnit);
        for (int i = 0; i < CAPS.length; i++) enable(CAPS[i], caps[i]);
        // A screen draws with an identity texture matrix; a glint drawn in 3D scales and moves it.
        GL11.glMatrixMode(GL11.GL_TEXTURE);
        GL11.glLoadIdentity();
        GL11.glMatrixMode(GL11.GL_MODELVIEW);
        GL11.glTexEnvi(GL11.GL_TEXTURE_ENV, GL11.GL_TEXTURE_ENV_MODE, GL11.GL_MODULATE);
        GL11.glBlendFunc(blendSrc, blendDst);
        GL11.glAlphaFunc(alphaFunc, alphaRef);
        GL11.glDepthFunc(depthFunc);
        GL11.glDepthMask(depthMask);
        GL11.glShadeModel(shadeModel);
        GL11.glColorMask(true, true, true, true);
        GL11.glPolygonMode(GL11.GL_FRONT_AND_BACK, GL11.GL_FILL);
        GL11.glColor4f(1f, 1f, 1f, 1f);
        mc.getTextureManager().bindTexture(TextureMap.locationItemsTexture);
    }

    /**
     * Puts back what a draw that broke off may have left open (alu's {@code tidy}): ends a display list still being
     * compiled (every later command would go into it instead of being drawn), closes a tessellator still drawing,
     * and brings the attribute and matrix stacks back to the batch's depth, popping what a renderer pushed and
     * pushing what it popped. Returns what was left open, or null.
     */
    private Problem tidy() {
        Problem left = null;
        try {
            if (GL11.glGetInteger(GL11.GL_LIST_INDEX) != 0) {
                GL11.glEndList();
                left = LEFT_COMPILING;
            }
        } catch (Throwable t) {
            ClientJobs.fatal(t);
            Run.LOG.warn("almanac: icons: cannot check for a display list left compiling", t);
        }
        if (stillDrawing()) {
            if (left == null) left = LEFT_DRAWING;
            try {
                Tessellator.instance.draw();
            } catch (Throwable t) {
                ClientJobs.fatal(t);
                stopDrawing();
            }
        }
        try {
            // The attribute pops first: they restore the active unit and matrix mode the stacks below depend on.
            level(GL11.GL_ATTRIB_STACK_DEPTH, attribDepth, true);
            OpenGlHelper.setActiveTexture(OpenGlHelper.defaultTexUnit);
            GL11.glMatrixMode(GL11.GL_TEXTURE);
            level(GL11.GL_TEXTURE_STACK_DEPTH, textureDepth, false);
            GL11.glMatrixMode(GL11.GL_PROJECTION);
            level(GL11.GL_PROJECTION_STACK_DEPTH, projectionDepth, false);
            GL11.glMatrixMode(GL11.GL_MODELVIEW);
            level(GL11.GL_MODELVIEW_STACK_DEPTH, modelviewDepth, false);
        } catch (Throwable t) {
            ClientJobs.fatal(t);
            Run.LOG.warn("almanac: icons: cannot bring the GL stacks back to their depth", t);
        }
        return left;
    }

    private static void level(int query, int depth, boolean attrib) {
        int now = GL11.glGetInteger(query);
        for (int d = now; d > depth; d--) {
            if (attrib) GL11.glPopAttrib();
            else GL11.glPopMatrix();
        }
        for (int d = now; d < depth; d++) {
            if (attrib) GL11.glPushAttrib(GL11.GL_ALL_ATTRIB_BITS);
            else GL11.glPushMatrix();
        }
    }

    private static boolean stillDrawing() {
        if (DRAWING == null) return false;
        try {
            return DRAWING.getBoolean(Tessellator.instance);
        } catch (IllegalAccessException e) {
            return false;
        }
    }

    /** The oracle's reset: marks the tessellator idle without drawing what it holds. */
    private static void stopDrawing() {
        if (DRAWING == null) return;
        try {
            DRAWING.setBoolean(Tessellator.instance, false);
        } catch (IllegalAccessException ignored) {
            // stillDrawing reads the same field, so this cannot happen once it answered true
        }
    }

    private int currentProgram() {
        if (!programs) return -1;
        try {
            return GL11.glGetInteger(GL20.GL_CURRENT_PROGRAM);
        } catch (RuntimeException e) {
            noPrograms(e);
            return -1;
        }
    }

    private void useProgram(int program) {
        if (!programs || program < 0) return;
        try {
            GL20.glUseProgram(program);
        } catch (RuntimeException e) {
            noPrograms(e);
        }
    }

    private void noPrograms(RuntimeException e) {
        programs = false;
        Run.LOG.warn("almanac: icons: this context has no shader programs to reset; drawing without", e);
    }

    private static void enable(int cap, boolean on) {
        if (on) GL11.glEnable(cap);
        else GL11.glDisable(cap);
    }

    private static void wipe(int x, int y, int w, int h, float shade) {
        GL11.glScissor(x, y, w, h);
        GL11.glClearColor(shade, shade, shade, 1f);
        GL11.glClear(GL11.GL_COLOR_BUFFER_BIT | GL11.GL_DEPTH_BUFFER_BIT);
    }

    /** A throwable as a problem: the game's crash wrapper removed, cut to 300 characters for the log (alu). */
    static Problem problem(Throwable t, String during) {
        Throwable cause = ClientJobs.unwrap(t);
        StackTraceElement[] at = cause.getStackTrace();
        String detail = String.valueOf(cause) + (at != null && at.length > 0 ? " at " + at[0] : "");
        if (during != null) detail += " (" + during + ")";
        if (detail.length() > 300) detail = detail.substring(0, 300);
        return new Problem("threw " + cause.getClass().getName(), detail);
    }

    private static Field field(String without, Class<?> owner, String... names) {
        try {
            return Reflect.field(owner, names);
        } catch (RuntimeException e) {
            Run.LOG.error("almanac: icons: {} has none of the fields {}; {}", owner.getName(), Arrays.toString(names),
                without);
            return null;
        }
    }
}
