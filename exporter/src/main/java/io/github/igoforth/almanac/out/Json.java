package io.github.igoforth.almanac.out;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * A minimal JSON tree and writer for raw records. Values are {@code null}, {@link String}, {@link Boolean},
 * {@link Byte}, {@link Short}, {@link Integer}, {@link Long}, {@link Obj} and {@link List}. There is no floating
 * point type: every number in the raw format is an integer (DESIGN §7), so a float or double is rejected rather than
 * written as {@code 1.0}.
 */
public final class Json {

    private Json() {}

    /** A JSON object that keeps its keys in insertion order. */
    public static final class Obj {

        private final LinkedHashMap<String, Object> fields = new LinkedHashMap<String, Object>();

        public Obj put(String key, Object value) {
            check(value);
            fields.put(key, value);
            return this;
        }

        public Object get(String key) {
            return fields.get(key);
        }

        public boolean isEmpty() {
            return fields.isEmpty();
        }

        @Override
        public String toString() {
            return write(this);
        }
    }

    public static Obj obj() {
        return new Obj();
    }

    public static List<Object> arr() {
        return new ArrayList<Object>();
    }

    public static String write(Object value) {
        StringBuilder out = new StringBuilder();
        write(value, out);
        return out.toString();
    }

    public static void write(Object value, StringBuilder out) {
        if (value == null) {
            out.append("null");
        } else if (value instanceof String) {
            string((String) value, out);
        } else if (value instanceof Boolean) {
            out.append(((Boolean) value).booleanValue() ? "true" : "false");
        } else if (isInteger(value)) {
            out.append(((Number) value).longValue());
        } else if (value instanceof Obj) {
            out.append('{');
            boolean first = true;
            for (Map.Entry<String, Object> field : ((Obj) value).fields.entrySet()) {
                if (!first) out.append(',');
                first = false;
                string(field.getKey(), out);
                out.append(':');
                write(field.getValue(), out);
            }
            out.append('}');
        } else if (value instanceof List) {
            out.append('[');
            boolean first = true;
            for (Object element : (List<?>) value) {
                if (!first) out.append(',');
                first = false;
                write(element, out);
            }
            out.append(']');
        } else {
            throw notRaw(value);
        }
    }

    private static boolean isInteger(Object value) {
        return value instanceof Integer || value instanceof Long || value instanceof Short || value instanceof Byte;
    }

    private static void check(Object value) {
        if (value == null || value instanceof String || value instanceof Boolean || isInteger(value)
            || value instanceof Obj || value instanceof List) return;
        throw notRaw(value);
    }

    private static IllegalArgumentException notRaw(Object value) {
        return new IllegalArgumentException("not a raw JSON value: " + value.getClass().getName());
    }

    /**
     * Writes a JSON string. Control characters are escaped, and so is any surrogate that is not half of a valid
     * pair, so the UTF-8 encoding of the output never replaces a character.
     */
    static void string(String s, StringBuilder out) {
        out.append('"');
        int length = s.length();
        for (int i = 0; i < length; i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"':
                    out.append("\\\"");
                    break;
                case '\\':
                    out.append("\\\\");
                    break;
                case '\n':
                    out.append("\\n");
                    break;
                case '\r':
                    out.append("\\r");
                    break;
                case '\t':
                    out.append("\\t");
                    break;
                case '\b':
                    out.append("\\b");
                    break;
                case '\f':
                    out.append("\\f");
                    break;
                default:
                    if (c < 0x20) {
                        unicode(c, out);
                    } else if (Character.isHighSurrogate(c)) {
                        if (i + 1 < length && Character.isLowSurrogate(s.charAt(i + 1))) {
                            out.append(c).append(s.charAt(++i));
                        } else {
                            unicode(c, out);
                        }
                    } else if (Character.isLowSurrogate(c)) {
                        unicode(c, out);
                    } else {
                        out.append(c);
                    }
            }
        }
        out.append('"');
    }

    private static void unicode(char c, StringBuilder out) {
        out.append("\\u");
        String hex = Integer.toHexString(c);
        for (int pad = hex.length(); pad < 4; pad++) out.append('0');
        out.append(hex);
    }
}
