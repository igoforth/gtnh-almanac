package io.github.igoforth.almanac.client.structures;

import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutionException;

import com.mojang.authlib.GameProfile;

import net.minecraft.block.Block;
import net.minecraft.entity.player.EntityPlayer;
import net.minecraft.init.Blocks;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.tileentity.TileEntity;
import net.minecraft.util.MovingObjectPosition;
import net.minecraft.util.Vec3;
import net.minecraft.world.World;
import net.minecraftforge.common.util.ForgeDirection;

import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.LimitReached;
import io.github.igoforth.almanac.run.Run;

/**
 * Builds one GregTech multiblock at one tier the way NEI's preview does, in a throwaway BlockRenderer6343 world,
 * and reads the built box back. The steps follow BlockRenderer6343's {@code GTGuiMultiblockHandler.placeMultiblock}
 * (1.4.26 in 2.9.3, checked 2026-12-20): turn GregTech's machine-update thread off for this thread, place the
 * controller item, face it south, set the trigger's {@code gt_hatch} channel, call the machine's preview hooks,
 * then {@code survivalConstruct} from a creative item source until nothing more changes, or {@code construct}
 * for a machine without survival construction. Each step a release lacks (the hatch channel, the preview hooks,
 * the update switch) is left out. Everything is reached by name; the constructor resolves the members once, and
 * {@link #controller} runs on the client thread, where the preview itself runs.
 */
final class Construction {

    static final String[] HANDLERS = {
        "blockrenderer6343.integration.gregtech.GTNEIMultiblockHandler",
        "blockrenderer6343.integration.gregtech.GT_NEI_MultiblockHandler",
        "blockrenderer6343.integration.nei.GT_NEI_MultiblocksHandler",
    };
    static final String WORLD = "blockrenderer6343.client.world.TrackedDummyWorld";
    static final String API = "com.gtnewhorizon.structurelib.StructureLibAPI";
    private static final String BR_UTIL = "blockrenderer6343.client.utils.BRUtil";
    private static final String FAKE_PLAYER_CLASS = "blockrenderer6343.client.world.ClientFakePlayer";
    private static final String TIER_DATA = "blockrenderer6343.client.utils.ConstructableData";
    private static final String ITEM_SOURCE = "blockrenderer6343.api.utils.CreativeItemSource";
    private static final String CONSTRUCTABLE = "com.gtnewhorizon.structurelib.alignment.constructable.IConstructable";
    private static final String SURVIVAL = "com.gtnewhorizon.structurelib.alignment.constructable.ISurvivalConstructable";
    private static final String PROVIDER = "com.gtnewhorizon.structurelib.alignment.constructable.IConstructableProvider";
    private static final String CHANNEL_DATA = "com.gtnewhorizon.structurelib.alignment.constructable.ChannelDataAccessor";
    private static final String ENVIRONMENT = "com.gtnewhorizon.structurelib.structure.ISurvivalBuildEnvironment";
    private static final String SOURCE = "com.gtnewhorizon.structurelib.structure.IItemSource";
    private static final String CHANNEL = "com.gtnewhorizon.structurelib.structure.IChannelDefinition";
    private static final String GT_CHANNELS = "gregtech.common.misc.GTStructureChannels";
    private static final String PREVIEW_MODIFIER = "gregtech.api.interfaces.INEIPreviewModifier";

    /** Where the controller goes: high enough that a structure has room below and above it. */
    static final int OX = 0, OY = 120, OZ = 0;
    /** How far around the controller a world without tracked bounds is read. */
    static final int REACH = 56;
    /** The most tiers built per controller. */
    static final int MOST_TIERS = 16;
    /** The most {@code survivalConstruct} calls per tier. */
    static final int ROUNDS = 64;
    /** The largest box read, in cells. */
    static final long MOST_CELLS = 1L << 24;
    /** {@code survivalConstruct}'s answer when the structure is complete. */
    private static final int COMPLETE = -1;
    /** {@code survivalConstruct}'s answer when the machine has no survival construction. */
    private static final int UNSUPPORTED = -2;

    private final Object handler;
    private final Method constructableStack;
    private final Constructor<?> newWorld;
    private final Method hasChanged;
    private final Method minPos;
    private final Method maxPos;
    private final EntityPlayer sharedPlayer;
    private final Constructor<?> newFakePlayer;
    private static final GameProfile FAKE_PROFILE = new GameProfile(
        UUID.fromString("518FDF18-EC2A-4322-832A-58ED1721309B"),
        "[GregTech]");
    /** Distinct palette entries, over the whole run, whose block has no item form. */
    int unpicked;
    /** {@code getPickBlock} calls that threw; the entry then fell back to {@code getItem}/{@code getDamageValue}. */
    int pickFailures;
    private final Object itemSource;
    private final Item projector;
    private final Class<?> survival;
    private final Class<?> constructable;
    private final Class<?> provider;
    private final Method survivalConstruct;
    private final Method createEnvironment;
    private final Method construct;
    private final Method getConstructable;
    private final Method tierData;
    private final Method maxTotalTier;
    private final Method channelDefinitions;
    private final Method normalizeValue;
    private final String hatchChannel;
    private final Method setChannelData;
    private final Class<?> previewModifier;
    private final Method onPreviewConstruct;
    private final Method onPreviewComplete;
    final Updates updates;

    /** First BlockRenderer6343 GregTech NEI handler class present in this pack, or {@code null}. */
    static Class<?> handlerClass() {
        for (String name : HANDLERS) {
            Class<?> c = optionalClass(name);
            if (c != null) return c;
        }
        return null;
    }

    /** @throws ReflectiveOperationException when a member every build needs is missing */
    Construction(Object handler) throws ReflectiveOperationException {
        this.handler = handler;
        constructable = Class.forName(CONSTRUCTABLE);
        constructableStack = find(handler.getClass(), "getConstructableStack", constructable);
        Class<?> worldType = Class.forName(WORLD);
        newWorld = worldType.getConstructor();
        hasChanged = find(worldType, "hasChanged");
        minPos = find(worldType, "getMinPos");
        maxPos = find(worldType, "getMaxPos");
        EntityPlayer shared = null;
        Constructor<?> fakeCtor = null;
        Class<?> brUtil = optionalClass(BR_UTIL);
        if (brUtil != null) {
            try {
                shared = (EntityPlayer) brUtil.getField("FAKE_PLAYER").get(null);
            } catch (NoSuchFieldException absent) {
                shared = null;
            }
        }
        if (shared == null) {
            Class<?> fakeType = Class.forName(FAKE_PLAYER_CLASS);
            fakeCtor = fakeType.getConstructor(World.class, GameProfile.class);
        }
        sharedPlayer = shared;
        newFakePlayer = fakeCtor;
        itemSource = Class.forName(ITEM_SOURCE).getField("instance").get(null);
        projector = (Item) required(Class.forName(API), "getDefaultHologramItem").invoke(null);
        if ((sharedPlayer == null && newFakePlayer == null) || itemSource == null || projector == null) {
            throw new IllegalStateException("BlockRenderer6343's fake player, creative item source or the hologram item is null");
        }
        survival = Class.forName(SURVIVAL);
        provider = Class.forName(PROVIDER);
        Class<?> environment = Class.forName(ENVIRONMENT);
        survivalConstruct = required(survival, "survivalConstruct", ItemStack.class, int.class, environment);
        createEnvironment = required(environment, "create", Class.forName(SOURCE), EntityPlayer.class);
        construct = required(constructable, "construct", ItemStack.class, boolean.class);
        getConstructable = required(provider, "getConstructable");

        Class<?> data = optionalClass(TIER_DATA);
        tierData = data == null ? null : find(data, "getTierData", constructable);
        maxTotalTier = data == null ? null : find(data, "getMaxTotalTier");
        channelDefinitions = data == null ? null : find(data, "getChannelDefinitions");
        Class<?> channel = optionalClass(CHANNEL);
        normalizeValue = channel == null ? null : find(channel, "normalizeValue", int.class);

        String hatch = null;
        Method set = null;
        Class<?> channels = optionalClass(GT_CHANNELS);
        Class<?> channelData = optionalClass(CHANNEL_DATA);
        if (channels != null && channelData != null) {
            try {
                Object constant = channels.getField("HATCH").get(null);
                Method get = find(channels, "get");
                Object name = constant == null || get == null ? null : get.invoke(constant);
                set = find(channelData, "setChannelData", ItemStack.class, String.class, int.class);
                if (name instanceof String && set != null) hatch = (String) name;
            } catch (NoSuchFieldException absent) {
                // a GregTech without the hatch channel
            } catch (InvocationTargetException e) {
                Run.LOG.warn("almanac: structures: GregTech's hatch channel could not be named; it is left unset", e.getCause());
            }
        }
        hatchChannel = hatch;
        setChannelData = hatch == null ? null : set;

        previewModifier = optionalClass(PREVIEW_MODIFIER);
        onPreviewConstruct = previewModifier == null ? null : find(previewModifier, "onPreviewConstruct", ItemStack.class);
        onPreviewComplete = previewModifier == null ? null
            : find(previewModifier, "onPreviewStructureComplete", ItemStack.class);
        updates = Updates.resolve();
    }

    boolean hasHatchChannel() {
        return hatchChannel != null;
    }

    boolean tracksBounds() {
        return minPos != null && maxPos != null;
    }

    /** What building one controller produced, and what went wrong along the way. */
    static final class Outcome {

        /** {@code <registry>@<meta>} of the controller once known, otherwise the machine's class. */
        String label;
        final List<Json.Obj> records = new ArrayList<Json.Obj>();
        /** Why nothing is written for this controller, or {@code null}. */
        String skip;
        int emptyTiers;
        int unsettledTiers;
        boolean tierUnknown;
        boolean capped;
        /** The tier above 1 whose build threw, ending the controller there; 0 when none did. */
        int stoppedAt;
        Throwable stopCause;

        Outcome(String label) {
            this.label = label;
        }
    }

    /** Tier 1 of a controller could not be built, so the controller has nothing to write. */
    static final class Failure extends Exception {

        private static final long serialVersionUID = 1L;

        final String controller;
        final int tier;

        Failure(String controller, int tier, Throwable cause) {
            super(controller + " could not be built at tier " + tier, cause);
            this.controller = controller;
            this.tier = tier;
        }
    }

    /**
     * Builds {@code prototype}'s controller at every tier up to its limit and returns its records, one per distinct
     * structure with every tier that builds it. A later tier that throws ends the controller there, keeping the
     * tiers before it. Runs on the client thread.
     *
     * @throws Failure when tier 1 throws
     * @throws Forms.Unrepresentable when the controller stack is one the contract cannot hold
     */
    Outcome controller(Object prototype) throws Exception {
        Outcome outcome = new Outcome(prototype.getClass().getName());
        ItemStack stack = controllerStack(prototype);
        if (stack == null || stack.getItem() == null) {
            outcome.skip = "no controller item";
            return outcome;
        }
        String key = Forms.itemKey(stack);
        if (key != null) outcome.label = key + " (" + prototype.getClass().getName() + ")";
        Json.Obj controller = Forms.stack(stack);
        int maxTier = maxTier(prototype, outcome);
        outcome.capped = maxTier > MOST_TIERS;
        TierGroups groups = new TierGroups();
        for (int tier = 1; tier <= Math.min(maxTier, MOST_TIERS); tier++) {
            Built built;
            try {
                built = build(prototype, stack, tier, outcome);
            } catch (Throwable t) {
                Throwable cause = unwrap(t);
                rethrowFatal(cause);
                if (tier == 1) throw new Failure(outcome.label, tier, cause);
                outcome.stoppedAt = tier;
                outcome.stopCause = cause;
                break;
            }
            if (built == null) {
                outcome.emptyTiers++;
            } else {
                groups.add(tier, built);
            }
        }
        if (groups.isEmpty()) {
            outcome.skip = "nothing built at any tier";
            return outcome;
        }
        for (Map.Entry<Built, List<Integer>> group : groups.entries()) {
            List<Object> tiers = Json.arr();
            tiers.addAll(group.getValue());
            Json.Obj record = Json.obj()
                .put("controller", controller)
                .put("tiers", tiers)
                .put("maxTier", Integer.valueOf(maxTier));
            outcome.records.add(group.getKey().into(record));
        }
        return outcome;
    }

    /** BlockRenderer6343's tier count for the controller, at least 1; 1 when it cannot be read. */
    private int maxTier(Object prototype, Outcome outcome) {
        if (tierData == null || maxTotalTier == null) {
            outcome.tierUnknown = true;
            return 1;
        }
        try {
            Object data = tierData.invoke(null, prototype);
            return data == null ? 1 : Math.max(1, ((Integer) maxTotalTier.invoke(data)).intValue());
        } catch (Exception e) {
            Run.LOG.warn("almanac: structures: no tier count for {}: {}", outcome.label, String.valueOf(unwrap(e)));
            outcome.tierUnknown = true;
            return 1;
        }
    }

    /** The controller's item stack: {@code handler.getConstructableStack} in 1.2.16+, else {@code getStackForm(1L)}. */
    private ItemStack controllerStack(Object prototype) throws ReflectiveOperationException {
        if (constructableStack != null) return (ItemStack) constructableStack.invoke(handler, prototype);
        Method getStackForm = find(prototype.getClass(), "getStackForm", long.class);
        return getStackForm == null ? null : (ItemStack) getStackForm.invoke(prototype, Long.valueOf(1L));
    }

    /** The structure built at {@code tier}, or {@code null} when nothing could be placed. */
    private Built build(Object prototype, ItemStack controllerItem, int tier, Outcome outcome) throws Exception {
        World world = (World) newWorld.newInstance();
        EntityPlayer player = sharedPlayer != null ? sharedPlayer
            : (EntityPlayer) newFakePlayer.newInstance(world, FAKE_PROFILE);
        boolean updating = updates.disable();
        try {
            ItemStack item = controllerItem.copy();
            item.getItem().onItemUse(item, player, world, OX, OY, OZ, 0, OX, OY, OZ);
            TileEntity te = world.getTileEntity(OX, OY, OZ);
            if (te == null) return null;
            Method mte = find(te.getClass(), "getMetaTileEntity");
            Object machine = mte == null ? null : mte.invoke(te);
            if (machine == null) return null;
            faceSouth(te);
            ItemStack trigger = new ItemStack(projector, tier);
            setHatchChannel(trigger, prototype);
            boolean modifies = onPreviewConstruct != null && previewModifier.isInstance(machine);
            if (modifies) onPreviewConstruct.invoke(machine, trigger);
            if (!construct(te, machine, trigger, world, player, outcome)) return null;
            if (modifies && onPreviewComplete != null) onPreviewComplete.invoke(machine, trigger);
            return read(world, player, facing(te));
        } finally {
            updates.restore(updating);
        }
    }

    /** Places the structure; false when the machine can be built neither way. */
    private boolean construct(TileEntity te, Object machine, ItemStack trigger, World world, EntityPlayer player,
        Outcome outcome) throws ReflectiveOperationException {
        if (survival.isInstance(machine)) {
            Object environment = createEnvironment.invoke(null, itemSource, player);
            for (int round = 0; round < ROUNDS; round++) {
                int placed = ((Integer) survivalConstruct.invoke(machine, trigger, Integer.valueOf(Integer.MAX_VALUE),
                    environment)).intValue();
                if (placed == UNSUPPORTED) {
                    construct.invoke(machine, trigger, Boolean.FALSE);
                    return true;
                }
                boolean changed = hasChanged != null ? ((Boolean) hasChanged.invoke(world)).booleanValue() : placed > 0;
                if (placed == COMPLETE || !changed) return true;
            }
            outcome.unsettledTiers++;
            return true;
        }
        Object target = constructable(te);
        if (target == null) target = constructable(machine);
        if (target == null) return false;
        construct.invoke(target, trigger, Boolean.FALSE);
        return true;
    }

    private Object constructable(Object candidate) throws ReflectiveOperationException {
        if (provider.isInstance(candidate)) return getConstructable.invoke(candidate);
        return constructable.isInstance(candidate) ? candidate : null;
    }

    /** Sets {@code gt_hatch} on the trigger, as the preview does, so hatch positions hold hatches. */
    private void setHatchChannel(ItemStack trigger, Object prototype) throws ReflectiveOperationException {
        if (hatchChannel == null) return;
        int value = 1;
        if (tierData != null && channelDefinitions != null && normalizeValue != null) {
            Object data = tierData.invoke(null, prototype);
            Object definitions = data == null ? null : channelDefinitions.invoke(data);
            Object definition = definitions instanceof Map ? ((Map<?, ?>) definitions).get(hatchChannel) : null;
            if (definition != null) value = ((Integer) normalizeValue.invoke(definition, Integer.valueOf(1))).intValue();
        }
        setChannelData.invoke(null, trigger, hatchChannel, Integer.valueOf(value));
    }

    private static void faceSouth(TileEntity te) throws ReflectiveOperationException {
        Method set = find(te.getClass(), "setFrontFacing", ForgeDirection.class);
        if (set != null) {
            set.invoke(te, ForgeDirection.SOUTH);
            return;
        }
        set = find(te.getClass(), "setFrontFacing", byte.class);
        if (set == null) throw new NoSuchMethodException(te.getClass().getName() + ".setFrontFacing");
        set.invoke(te, Byte.valueOf((byte) ForgeDirection.SOUTH.ordinal()));
    }

    /**
     * The controller's front as the contract names it, read back rather than assumed: a machine that refuses
     * south keeps the facing it was placed with.
     */
    private static String facing(TileEntity te) throws ReflectiveOperationException {
        Method get = find(te.getClass(), "getFrontFacing");
        if (get == null) throw new NoSuchMethodException(te.getClass().getName() + ".getFrontFacing");
        Object value = get.invoke(te);
        ForgeDirection direction = null;
        if (value instanceof ForgeDirection) {
            direction = (ForgeDirection) value;
        } else if (value instanceof Number) {
            direction = ForgeDirection.getOrientation(((Number) value).intValue());
        }
        if (direction == null || direction == ForgeDirection.UNKNOWN) {
            throw new IllegalStateException("the controller reports no front facing: " + value);
        }
        return direction.name().toLowerCase(Locale.ROOT);
    }

    /** Reads the smallest box around every placed block, as block registry name and world meta plus picked item. */
    private Built read(World world, EntityPlayer player, String facing) throws ReflectiveOperationException {
        int[] region = trackedRegion(world);
        boolean tracked = region != null;
        if (!tracked) {
            region = new int[] { OX - REACH, Math.max(1, OY - REACH), OZ - REACH, OX + REACH, Math.min(255, OY + REACH),
                OZ + REACH };
        } else if (region.length == 0) {
            return null;
        }
        if (cells(region) > MOST_CELLS) {
            throw new IllegalStateException("a placed region of " + cells(region) + " cells, over the " + MOST_CELLS + " read");
        }
        int x1 = Integer.MAX_VALUE, y1 = Integer.MAX_VALUE, z1 = Integer.MAX_VALUE;
        int x2 = Integer.MIN_VALUE, y2 = Integer.MIN_VALUE, z2 = Integer.MIN_VALUE;
        for (int y = region[1]; y <= region[4]; y++) {
            for (int z = region[2]; z <= region[5]; z++) {
                for (int x = region[0]; x <= region[3]; x++) {
                    if (!placed(world.getBlock(x, y, z))) continue;
                    x1 = Math.min(x1, x);
                    x2 = Math.max(x2, x);
                    y1 = Math.min(y1, y);
                    y2 = Math.max(y2, y);
                    z1 = Math.min(z1, z);
                    z2 = Math.max(z2, z);
                }
            }
        }
        if (x2 < x1) return null;
        if (!tracked && (x1 == region[0] || y1 == region[1] || z1 == region[2] || x2 == region[3] || y2 == region[4]
            || z2 == region[5])) {
            throw new IllegalStateException("the structure reaches the edge of the region read, " + REACH
                + " blocks around the controller");
        }
        if (!placed(world.getBlock(OX, OY, OZ))) throw new IllegalStateException("the controller is gone after building");
        Palette palette = new Palette();
        Runs.Encoder runs = new Runs.Encoder();
        Map<Block, String> names = new IdentityHashMap<Block, String>();
        Map<String, ItemStack> picks = new HashMap<String, ItemStack>();
        for (int y = y1; y <= y2; y++) {
            for (int z = z1; z <= z2; z++) {
                for (int x = x1; x <= x2; x++) {
                    Block block = world.getBlock(x, y, z);
                    if (!placed(block)) {
                        runs.add(0);
                        continue;
                    }
                    String name = name(block, names);
                    int meta = world.getBlockMetadata(x, y, z);
                    ItemStack item = picked(block, meta, name, world, player, x, y, z, picks);
                    String itemName = item == null ? null : Forms.registryName(item.getItem());
                    int before = palette.size();
                    runs.add(palette.indexOf(name, meta, itemName, itemName == null ? 0 : Forms.meta(item)));
                    if (itemName == null && palette.size() > before) unpicked++;
                }
            }
        }
        return new Built(x2 - x1 + 1, y2 - y1 + 1, z2 - z1 + 1, OX - x1, OY - y1, OZ - z1, facing, palette.entries(),
            runs.finish());
    }

    private static long cells(int[] region) {
        return (long) (region[3] - region[0] + 1) * (region[4] - region[1] + 1) * (region[5] - region[2] + 1);
    }

    /**
     * The item a player places to get this block: {@code getPickBlock} (GregTech's machine block answers with the
     * machine's own stack from its tile entity), else {@code getItem} and {@code getDamageValue}, as Forge's default
     * pick does. Picks of blocks without a tile entity are cached by block and meta. {@code null} when there is none.
     */
    private ItemStack picked(Block block, int meta, String name, World world, EntityPlayer player, int x, int y, int z,
        Map<String, ItemStack> picks) {
        boolean shared = !block.hasTileEntity(meta);
        String key = name + "@" + meta;
        if (shared && picks.containsKey(key)) return picks.get(key);
        ItemStack item = null;
        try {
            MovingObjectPosition target = new MovingObjectPosition(x, y, z, 1,
                Vec3.createVectorHelper(x + 0.5, y + 0.5, z + 0.5));
            item = block.getPickBlock(target, world, x, y, z, player);
        } catch (Throwable t) {
            rethrowFatal(t);
            pickFailures++;
        }
        if (item == null || item.getItem() == null) {
            try {
                Item dropped = block.getItem(world, x, y, z);
                item = dropped == null ? null : new ItemStack(dropped, 1, block.getDamageValue(world, x, y, z));
            } catch (Throwable t) {
                rethrowFatal(t);
                item = null;
            }
        }
        if (item != null && item.getItem() == null) item = null;
        if (shared) picks.put(key, item);
        return item;
    }

    private static boolean placed(Block block) {
        return block != null && block != Blocks.air;
    }

    private static String name(Block block, Map<Block, String> names) {
        String known = names.get(block);
        if (known != null) return known;
        Object name = Block.blockRegistry.getNameForObject(block);
        if (name == null) throw new Forms.Unrepresentable("a placed block without a registry name");
        names.put(block, name.toString());
        return name.toString();
    }

    /**
     * The bounds of everything the world was asked to place ({@code TrackedDummyWorld.getMinPos/getMaxPos}) as
     * {@code {x1, y1, z1, x2, y2, z2}}; an empty array when nothing was placed; {@code null} when this
     * BlockRenderer6343 does not track them.
     */
    private int[] trackedRegion(World world) throws ReflectiveOperationException {
        if (minPos == null || maxPos == null) return null;
        float[] lo = vector(minPos.invoke(world));
        float[] hi = vector(maxPos.invoke(world));
        if (lo == null || hi == null) return null;
        if (lo[0] > hi[0] || lo[1] > hi[1] || lo[2] > hi[2]) return new int[0];
        int[] region = new int[6];
        for (int i = 0; i < 3; i++) {
            if (Math.abs(lo[i]) > 3.0e7f || Math.abs(hi[i]) > 3.0e7f) return null;
            region[i] = (int) Math.floor(lo[i]);
            region[i + 3] = (int) Math.ceil(hi[i]);
        }
        return region;
    }

    /** The public {@code x}, {@code y}, {@code z} of a JOML {@code Vector3f}, or {@code null}. */
    private static float[] vector(Object v) throws ReflectiveOperationException {
        if (v == null) return null;
        Class<?> type = v.getClass();
        return new float[] { type.getField("x").getFloat(v), type.getField("y").getFloat(v), type.getField("z").getFloat(v) };
    }

    /**
     * GregTech's per-thread switch for the machine-block-update thread, which must stay off while a throwaway
     * world is built. 2.9.3 keeps it on {@code GTMod.proxy.getRunnableUpdateManager()}; earlier releases have
     * static methods on {@code RunnableMachineUpdate}; a release with neither builds with updates left on.
     */
    static final class Updates {

        private final Object target;
        private final Method isEnabled;
        private final Method setEnabled;
        final String where;

        private Updates(Object target, Method isEnabled, Method setEnabled, String where) {
            this.target = target;
            this.isEnabled = isEnabled;
            this.setEnabled = setEnabled;
            this.where = where;
        }

        boolean found() {
            return setEnabled != null;
        }

        static Updates resolve() {
            for (String modName : new String[] { "gregtech.GTMod", "gregtech.GT_Mod" }) {
                try {
                    Class<?> mod = Class.forName(modName);
                    Object proxy = null;
                    for (String field : new String[] { "proxy", "gregtechproxy" }) {
                        try {
                            proxy = mod.getField(field).get(null);
                        } catch (NoSuchFieldException absent) {
                            continue;
                        }
                        if (proxy != null) break;
                    }
                    Method managerOf = proxy == null ? null : find(proxy.getClass(), "getRunnableUpdateManager");
                    Object manager = managerOf == null ? null : managerOf.invoke(proxy);
                    if (manager != null) {
                        Method is = find(manager.getClass(), "isCurrentThreadEnabled");
                        Method set = find(manager.getClass(), "setCurrentThreadEnabled", boolean.class);
                        if (is != null && set != null) {
                            return new Updates(manager, is, set, modName + ".proxy.getRunnableUpdateManager()");
                        }
                    }
                } catch (ClassNotFoundException | LinkageError | IllegalAccessException
                    | InvocationTargetException absent) {
                    // try the next class
                }
            }
            for (String cls : new String[] {
                "gregtech.api.threads.RunnableMachineUpdate",
                "gregtech.api.threads.GT_Runnable_MachineBlockUpdate"
            }) {
                Class<?> updates = optionalClass(cls);
                Method is = updates == null ? null : find(updates, "isCurrentThreadEnabled");
                Method set = updates == null ? null : find(updates, "setCurrentThreadEnabled", boolean.class);
                if (is != null && set != null) return new Updates(null, is, set, cls);
            }
            return new Updates(null, null, null, null);
        }

        /** Turns updates off for this thread and returns whether they were on. */
        boolean disable() throws ReflectiveOperationException {
            if (!found()) return false;
            boolean was = ((Boolean) isEnabled.invoke(target)).booleanValue();
            if (was) setEnabled.invoke(target, Boolean.FALSE);
            return was;
        }

        void restore(boolean was) throws ReflectiveOperationException {
            if (was) setEnabled.invoke(target, Boolean.TRUE);
        }
    }

    /** The public method, made callable even when its class is not public; {@code null} when there is none. */
    static Method find(Class<?> type, String name, Class<?>... parameters) {
        try {
            Method method = type.getMethod(name, parameters);
            method.setAccessible(true);
            return method;
        } catch (NoSuchMethodException absent) {
            return null;
        }
    }

    private static Method required(Class<?> type, String name, Class<?>... parameters) throws NoSuchMethodException {
        Method method = type.getMethod(name, parameters);
        method.setAccessible(true);
        return method;
    }

    static Class<?> optionalClass(String name) {
        try {
            return Class.forName(name);
        } catch (ClassNotFoundException | LinkageError absent) {
            return null;
        }
    }

    /** The exception behind reflection and client-thread wrappers. */
    static Throwable unwrap(Throwable t) {
        Throwable cause = t;
        while ((cause instanceof InvocationTargetException || cause instanceof ExecutionException)
            && cause.getCause() != null) {
            cause = cause.getCause();
        }
        return cause;
    }

    static void rethrowFatal(Throwable t) {
        if (t instanceof LimitReached) throw (LimitReached) t;
        if (t instanceof VirtualMachineError) throw (VirtualMachineError) t;
    }
}
