package io.github.igoforth.almanac.server;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.TreeMap;

import net.minecraft.item.ItemStack;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.LimitReached;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.reflect.Reflect;
import io.github.igoforth.almanac.run.Collector;

/** A server collector that reads another mod's registry by reflection; a broken entry costs only itself. */
abstract class Registry implements Collector {

    private final String id;
    private final String marker;
    final Skips skipped;

    /**
     * @param marker the class that shows the mod is there; without it the collector is {@code absent}
     * @param noun   what one entry is, singular, for the notes
     */
    Registry(String id, String marker, String noun) {
        this.id = id;
        this.marker = marker;
        this.skipped = new Skips(noun);
    }

    interface Reader {

        /** The entry's record, or {@code null} to leave it out without a note. */
        Json.Obj read() throws Exception;
    }

    @Override
    public final String id() {
        return id;
    }

    @Override
    public final Side side() {
        return Side.SERVER;
    }

    @Override
    public final boolean present() {
        try {
            Class.forName(marker, false, Registry.class.getClassLoader());
            return true;
        } catch (ClassNotFoundException | LinkageError absent) {
            return false;
        }
    }

    @Override
    public final void collect(Sink sink) throws Exception {
        try {
            entries(sink);
        } finally {
            skipped.note(sink);
        }
    }

    abstract void entries(Sink sink) throws Exception;

    final void entry(Sink sink, Reader reader) {
        Json.Obj record;
        try {
            record = reader.read();
        } catch (Throwable thrown) {
            Throwable t = thrown instanceof InvocationTargetException && thrown.getCause() != null ? thrown.getCause()
                : thrown;
            if (t instanceof LimitReached) throw (LimitReached) t;
            if (t instanceof VirtualMachineError) throw (VirtualMachineError) t;
            if (t instanceof Forms.Unrepresentable) skipped.add(t.getMessage());
            else skipped.threw(t);
            return;
        }
        if (record != null) sink.write(record);
    }

    /** Calls a public method without parameters, inherited and default ones included. */
    static Object call(Object target, String name) throws Exception {
        Method method = target.getClass().getMethod(name);
        method.setAccessible(true);
        return method.invoke(target);
    }

    static Object field(Object target, String name) {
        return Reflect.get(Reflect.field(target.getClass(), name), target);
    }

    static Integer integer(Object number) {
        return Integer.valueOf(((Number) number).intValue());
    }

    /** A probability as 1/10000, rounded. */
    static int chance(Object probability) {
        return (int) Math.round(((Number) probability).doubleValue() * Forms.ALWAYS);
    }

    static Collection<?> all(Object collection) {
        return collection == null ? Collections.emptyList() : (Collection<?>) collection;
    }

    /** The stacks as one kept slot that any of them fills, or {@code null} when there are none. */
    static Json.Obj anyOf(Collection<?> stacks) {
        TreeMap<String, Object> members = new TreeMap<String, Object>();
        for (Object stack : stacks) {
            if (!(stack instanceof ItemStack) || ((ItemStack) stack).getItem() == null) continue;
            Json.Obj form = Forms.stack((ItemStack) stack);
            members.put(Json.write(form), form);
        }
        if (members.isEmpty()) return null;
        List<Object> list = Json.arr();
        list.addAll(members.values());
        return Forms.kept(Forms.slot(Forms.alternatives(list, null, 1)));
    }
}
