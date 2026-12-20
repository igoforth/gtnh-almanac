package io.github.igoforth.almanac.reflect;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.Serializable;
import java.lang.reflect.Field;
import java.lang.reflect.Method;

import org.junit.jupiter.api.Test;

class ReflectTest {

    /** A class as a development environment sees it: MCP names. */
    static class Mcp {

        private int recipeWidth = 2;

        private int getWidth() {
            return 2;
        }
    }

    /** The same class as a production game sees it: SRG names only. */
    static class Srg {

        private int field_77576_b = 3;

        private int func_77570_a() {
            return 3;
        }
    }

    /** Both names present: the first candidate wins. */
    static class Both {

        private int recipeWidth = 4;
        private int field_77576_b = 5;
    }

    static class Child extends Srg implements Serializable {

        private static final long serialVersionUID = 1L;
    }

    interface Marker {}

    interface Sub extends Marker {}

    static class Deep implements Sub {}

    static class DeeperStill extends Deep {}

    @Test
    void findsTheMcpName() {
        Field f = Reflect.field(Mcp.class, "recipeWidth", "field_77576_b");
        assertEquals("recipeWidth", f.getName());
        assertEquals(2, Reflect.getInt(f, new Mcp()));
    }

    @Test
    void fallsBackToTheSrgName() {
        Field f = Reflect.field(Srg.class, "recipeWidth", "field_77576_b");
        assertEquals("field_77576_b", f.getName());
        assertEquals(3, Reflect.getInt(f, new Srg()));
    }

    @Test
    void triesTheMcpNameFirst() {
        assertEquals(4, Reflect.getInt(Reflect.field(Both.class, "recipeWidth", "field_77576_b"), new Both()));
    }

    @Test
    void searchesSuperclasses() {
        Field f = Reflect.field(Child.class, "recipeWidth", "field_77576_b");
        assertEquals(Srg.class, f.getDeclaringClass());
        assertEquals(3, Reflect.getInt(f, new Child()));
        assertEquals(Integer.valueOf(3), Reflect.get(f, new Child()));
    }

    @Test
    void cachesLookups() {
        assertSame(
            Reflect.field(Srg.class, "recipeWidth", "field_77576_b"),
            Reflect.field(Srg.class, "recipeWidth", "field_77576_b"));
    }

    @Test
    void namesEveryCandidateWhenNoneExists() {
        IllegalStateException e = assertThrows(
            IllegalStateException.class,
            () -> Reflect.field(Mcp.class, "recipeHeight", "field_77577_c"));
        assertTrue(e.getMessage().contains("recipeHeight"));
        assertTrue(e.getMessage().contains("field_77577_c"));
    }

    @Test
    void resolvesMethodsTheSameWay() throws Exception {
        Method mcp = Reflect.method(Mcp.class, new Class<?>[0], "getWidth", "func_77570_a");
        Method srg = Reflect.method(Child.class, new Class<?>[0], "getWidth", "func_77570_a");
        assertEquals("getWidth", mcp.getName());
        assertEquals("func_77570_a", srg.getName());
        assertEquals(Integer.valueOf(3), srg.invoke(new Child()));
        assertThrows(
            IllegalStateException.class,
            () -> Reflect.method(Mcp.class, new Class<?>[] { int.class }, "getWidth"));
    }

    @Test
    void matchesSupertypesByName() {
        assertTrue(Reflect.isA(DeeperStill.class, Marker.class.getName()));
        assertTrue(Reflect.isA(DeeperStill.class, Deep.class.getName()));
        assertTrue(Reflect.isA(Child.class, Serializable.class.getName()));
        assertFalse(Reflect.isA(Srg.class, Marker.class.getName()));
        assertFalse(Reflect.isA(Deep.class, "com.gtnewhorizon.structurelib.alignment.constructable.IConstructable"));
    }
}
