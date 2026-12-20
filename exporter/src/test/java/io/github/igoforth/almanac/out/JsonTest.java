package io.github.igoforth.almanac.out;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.Arrays;

import org.junit.jupiter.api.Test;

class JsonTest {

    @Test
    void writesIntegersAsIntegers() {
        Json.Obj o = Json.obj()
            .put("i", Integer.valueOf(30))
            .put("negative", Integer.valueOf(-32))
            .put("long", Long.valueOf(160000000000L))
            .put("min", Long.valueOf(Long.MIN_VALUE))
            .put("short", Short.valueOf((short) -5))
            .put("byte", Byte.valueOf((byte) 7));
        assertEquals(
            "{\"i\":30,\"negative\":-32,\"long\":160000000000,\"min\":-9223372036854775808,\"short\":-5,\"byte\":7}",
            o.toString());
    }

    @Test
    void rejectsFloatingPoint() {
        assertThrows(IllegalArgumentException.class, () -> Json.obj().put("x", Double.valueOf(1.0)));
        assertThrows(IllegalArgumentException.class, () -> Json.obj().put("x", Float.valueOf(1.0f)));
        assertThrows(IllegalArgumentException.class, () -> Json.write(Arrays.<Object>asList(Double.valueOf(2))));
    }

    @Test
    void keepsKeyOrderAndNests() {
        Json.Obj o = Json.obj().put("b", Boolean.TRUE).put("a", null).put("list", Arrays.<Object>asList(
            Json.obj().put("x", Integer.valueOf(1)),
            null,
            "s"));
        assertEquals("{\"b\":true,\"a\":null,\"list\":[{\"x\":1},null,\"s\"]}", o.toString());
    }

    @Test
    void escapesStrings() {
        assertEquals("\"q\\\"b\\\\n\\nt\\tc\\u0001d\\u001f\"", Json.write("q\"b\\n\nt\tc\u0001d\u001f"));
        assertEquals("\"\\b\\f\\r\"", Json.write("\b\f\r"));
        // Non-ASCII stays as is; UTF-8 carries it.
        assertEquals("\"Größe 中文 \u00e9\"", Json.write("Größe 中文 \u00e9"));
    }

    @Test
    void keepsSurrogatePairsAndEscapesLoneSurrogates() {
        String pair = new String(Character.toChars(0x1F600));
        assertEquals("\"" + pair + "\"", Json.write(pair));
        assertEquals("\"a\\ud800b\"", Json.write("a\ud800b"));
        assertEquals("\"\\udc00\"", Json.write("\udc00"));
        assertEquals("\"x\\ud83d\"", Json.write("x\ud83d"));
    }
}
