package io.github.igoforth.almanac.reflect;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Cached reflective access by a list of candidate names. Vanilla Minecraft members go by their MCP name in a
 * development environment and by their SRG name in a production game, so callers pass both: MCP first, then SRG,
 * for example {@code field(ItemStack.class, "itemDamage", "field_77991_e")}. Forge and other mods keep one name
 * everywhere. The owner class and its superclasses are searched, and the member is made accessible.
 */
public final class Reflect {

    private static final ConcurrentHashMap<String, Field> FIELDS = new ConcurrentHashMap<String, Field>();
    private static final ConcurrentHashMap<String, Method> METHODS = new ConcurrentHashMap<String, Method>();

    private Reflect() {}

    /**
     * The first of {@code names} declared on {@code owner} or one of its superclasses.
     *
     * @throws IllegalStateException when no candidate exists
     */
    public static Field field(Class<?> owner, String... names) {
        String key = owner.getName() + "#" + Arrays.toString(names);
        Field cached = FIELDS.get(key);
        if (cached != null) return cached;
        for (String name : names) {
            for (Class<?> c = owner; c != null; c = c.getSuperclass()) {
                try {
                    Field f = c.getDeclaredField(name);
                    f.setAccessible(true);
                    FIELDS.put(key, f);
                    return f;
                } catch (NoSuchFieldException ignored) {}
            }
        }
        throw new IllegalStateException("no field " + Arrays.toString(names) + " on " + owner.getName());
    }

    /**
     * The first of {@code names} with exactly {@code parameters}, declared on {@code owner} or a superclass.
     *
     * @throws IllegalStateException when no candidate exists
     */
    public static Method method(Class<?> owner, Class<?>[] parameters, String... names) {
        String key = owner.getName() + "#" + Arrays.toString(names) + Arrays.toString(parameters);
        Method cached = METHODS.get(key);
        if (cached != null) return cached;
        for (String name : names) {
            for (Class<?> c = owner; c != null; c = c.getSuperclass()) {
                try {
                    Method m = c.getDeclaredMethod(name, parameters);
                    m.setAccessible(true);
                    METHODS.put(key, m);
                    return m;
                } catch (NoSuchMethodException ignored) {}
            }
        }
        throw new IllegalStateException(
            "no method " + Arrays.toString(names) + Arrays.toString(parameters) + " on " + owner.getName());
    }

    public static Object get(Field field, Object target) {
        try {
            return field.get(target);
        } catch (IllegalAccessException e) {
            throw new IllegalStateException(e);
        }
    }

    public static int getInt(Field field, Object target) {
        try {
            return field.getInt(target);
        } catch (IllegalAccessException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Whether {@code type}, a superclass or any interface it implements has the binary name {@code name}. */
    public static boolean isA(Class<?> type, String name) {
        for (Class<?> c = type; c != null; c = c.getSuperclass()) {
            if (c.getName().equals(name) || implementsNamed(c, name)) return true;
        }
        return false;
    }

    private static boolean implementsNamed(Class<?> type, String name) {
        for (Class<?> i : type.getInterfaces()) {
            if (i.getName().equals(name) || implementsNamed(i, name)) return true;
        }
        return false;
    }
}
