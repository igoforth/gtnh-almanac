package io.github.igoforth.almanac.out;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.zip.GZIPInputStream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class JsonlSinkTest {

    @TempDir
    File dir;

    static List<String> lines(File gz) throws IOException {
        List<String> lines = new ArrayList<String>();
        BufferedReader in = new BufferedReader(
            new InputStreamReader(new GZIPInputStream(new FileInputStream(gz)), StandardCharsets.UTF_8));
        try {
            for (String line; (line = in.readLine()) != null;) lines.add(line);
        } finally {
            in.close();
        }
        return lines;
    }

    @Test
    void writesPartThenRenamesOnClose() throws IOException {
        JsonlSink sink = new JsonlSink(dir, "mods");
        sink.write(Json.obj().put("id", "Forge").put("name", "Minecraft Forge").put("version", "10.13.4.1614"));
        sink.write(Json.obj().put("id", "gtnhalmanac").put("name", "gtnh-almanac exporter").put("version", "0.0.0"));
        assertTrue(new File(dir, "mods.jsonl.gz.part").isFile());
        assertFalse(new File(dir, "mods.jsonl.gz").exists());
        sink.close();
        sink.close();
        assertFalse(new File(dir, "mods.jsonl.gz.part").exists());
        assertEquals(2, sink.rows());
        assertEquals(
            Arrays.asList(
                "{\"id\":\"Forge\",\"name\":\"Minecraft Forge\",\"version\":\"10.13.4.1614\"}",
                "{\"id\":\"gtnhalmanac\",\"name\":\"gtnh-almanac exporter\",\"version\":\"0.0.0\"}"),
            lines(sink.file()));
    }

    @Test
    void writesUtf8() throws IOException {
        JsonlSink sink = new JsonlSink(dir, "names.zh_CN");
        sink.write(Json.obj().put("name", "铁锭"));
        sink.close();
        assertEquals("names.zh_CN.jsonl.gz", sink.file().getName());
        assertEquals(Arrays.asList("{\"name\":\"铁锭\"}"), lines(sink.file()));
    }

    @Test
    void anEmptySinkIsAnEmptyGzipFile() throws IOException {
        JsonlSink sink = new JsonlSink(dir, "smelting");
        sink.close();
        assertEquals(0, sink.rows());
        assertTrue(lines(sink.file()).isEmpty());
    }

    @Test
    void stopsAtTheDeadline() throws IOException {
        JsonlSink sink = new JsonlSink(dir, "crafting", System.nanoTime() - 1, "stopped");
        LimitReached limit = assertThrows(LimitReached.class, () -> sink.write(Json.obj()));
        assertEquals("stopped", limit.getMessage());
        assertEquals(0, sink.rows());
        sink.close();
    }

    @Test
    void discardLeavesNoFile() throws IOException {
        JsonlSink sink = new JsonlSink(dir, "oredict");
        sink.write(Json.obj().put("ore", "plankWood"));
        sink.discard();
        assertFalse(new File(dir, "oredict.jsonl.gz.part").exists());
        assertFalse(new File(dir, "oredict.jsonl.gz").exists());
    }

    @Test
    void keepsNotesInOrder() throws IOException {
        JsonlSink sink = new JsonlSink(dir, "fluids");
        sink.note("first");
        sink.note("second");
        sink.close();
        assertEquals(Arrays.asList("first", "second"), sink.notes());
    }
}
