package io.github.igoforth.almanac.run;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.regex.Pattern;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;

class RunTest {

    @TempDir
    File dir;

    /** A collector driven by a script: write {@code rows} rows, then throw {@code error} if set. */
    static final class Scripted implements Collector {

        final String id;
        final boolean present;
        final int rows;
        final RuntimeException error;

        Scripted(String id, boolean present, int rows, RuntimeException error) {
            this.id = id;
            this.present = present;
            this.rows = rows;
            this.error = error;
        }

        @Override
        public String id() {
            return id;
        }

        @Override
        public Side side() {
            return Side.SERVER;
        }

        @Override
        public boolean present() {
            return present;
        }

        @Override
        public void collect(Sink sink) {
            sink.note("ran");
            for (int i = 0; i < rows; i++) sink.write(Json.obj().put("i", Integer.valueOf(i)));
            if (error != null) throw error;
        }
    }

    @Test
    void completeWhenNothingGoesWrong() {
        Run.Report r = Run.collect(new Scripted("mods", true, 3, null), dir, -1);
        assertEquals("complete", r.status);
        assertEquals(3, r.rows);
        assertEquals(Collections.singletonList("ran"), r.notes);
        assertTrue(new File(dir, "mods.jsonl.gz").isFile());
        assertFalse(new File(dir, "mods.jsonl.gz.part").exists());
    }

    @Test
    void absentWritesNoFile() {
        Run.Report r = Run.collect(new Scripted("gregtech-maps", false, 3, null), dir, -1);
        assertEquals("absent", r.status);
        assertEquals(0, r.rows);
        assertEquals(1, r.notes.size());
        assertFalse(new File(dir, "gregtech-maps.jsonl.gz").exists());
    }

    @Test
    void failedWhenItThrowsBeforeARow() {
        Run.Report r = Run.collect(new Scripted("fluids", true, 0, new IllegalStateException("boom")), dir, -1);
        assertEquals("failed", r.status);
        assertEquals(0, r.rows);
        assertEquals("ran", r.notes.get(0));
        assertTrue(r.notes.get(1).startsWith("threw java.lang.IllegalStateException: boom at "));
        assertFalse(new File(dir, "fluids.jsonl.gz").exists());
        assertFalse(new File(dir, "fluids.jsonl.gz.part").exists());
    }

    @Test
    void partialWhenItThrowsAfterRows() {
        Run.Report r = Run.collect(new Scripted("crafting", true, 2, new NullPointerException()), dir, -1);
        assertEquals("partial", r.status);
        assertEquals(2, r.rows);
        assertTrue(r.notes.get(1).startsWith("threw java.lang.NullPointerException"));
        assertTrue(new File(dir, "crafting.jsonl.gz").isFile());
    }

    @Test
    void partialWithANoteAtTheTimeLimit() {
        Run.Report r = Run.collect(new Scripted("oredict", true, 5, null), dir, 0);
        assertEquals("partial", r.status);
        assertEquals(0, r.rows);
        assertEquals("stopped at its time limit of 0 s (almanac.limit.oredict)", r.notes.get(1));
        Run.Report fractional = Run.collect(new Scripted("smelting", true, 0, null), dir, 0.5);
        assertEquals("complete", fractional.status);
    }

    @Test
    void parsesOnly() {
        assertEquals(new LinkedHashSet<String>(Arrays.asList("names", "tooltips")), Run.parseOnly(" names, tooltips ,"));
        assertEquals(null, Run.parseOnly(null));
    }

    @Test
    void writesRunJsonThenDone() throws IOException {
        File jar = new File(dir, "gtnhalmanac-0.0.0.jar");
        Files.write(jar.toPath(), "jar bytes".getBytes(StandardCharsets.UTF_8));
        Run run = new Run(dir, "2.9.3", "0123abcd", jar, new LinkedHashSet<String>(Arrays.asList("mods", "fluids")));
        List<Collector> collectors = Arrays.<Collector>asList(
            new Scripted("mods", true, 1, null),
            new Scripted("fluids", true, 0, new IllegalStateException()),
            new Scripted("oredict", true, 1, null));
        run.side(Side.SERVER, collectors);

        assertTrue(new File(dir, "done").isFile());
        assertFalse(new File(dir, "run.json.part").exists());
        assertFalse(new File(dir, "oredict.jsonl.gz").exists());
        String json = new String(Files.readAllBytes(new File(dir, "run.json").toPath()), StandardCharsets.UTF_8);
        String timestamp = "\"\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z\"";
        Pattern expected = Pattern.compile(
            Pattern.quote(
                "{\"side\":\"server\",\"format\":1,\"exporter\":{\"tree\":\"0123abcd\",\"jarSha256\":"
                    + "\"fba6a4ac61e440c7309ae013e5c5c7ac0a9000c8a3bab7def760b499d587b1d0\"},\"java\":\"")
                + "[^\"]+"
                + Pattern.quote("\",\"lang\":\"en_US\",\"release\":\"2.9.3\",\"startedAt\":")
                + timestamp
                + Pattern.quote(",\"finishedAt\":")
                + timestamp
                + Pattern.quote(
                    ",\"status\":\"ok\",\"collectors\":[{\"id\":\"mods\",\"status\":\"complete\",\"rows\":1,\"ms\":")
                + "\\d+"
                + Pattern.quote(",\"notes\":[\"ran\"]},{\"id\":\"fluids\",\"status\":\"failed\",\"rows\":0,\"ms\":")
                + "\\d+"
                + Pattern.quote(",\"notes\":[\"ran\",\"threw java.lang.IllegalStateException at ")
                + "[^\"]+"
                + Pattern.quote("\"]}]}\n"));
        assertTrue(expected.matcher(json).matches(), json);
    }

    @Test
    void failsTheRunWithoutReleaseOrJar() throws IOException {
        Run run = new Run(dir, null, "", new File(dir, "missing.jar"), null);
        run.side(Side.SERVER, Collections.<Collector>emptyList());
        String json = new String(Files.readAllBytes(new File(dir, "run.json").toPath()), StandardCharsets.UTF_8);
        assertTrue(json.contains("\"status\":\"failed\""), json);
        assertTrue(json.contains("\"release\":\"unset\""), json);
        assertTrue(json.contains("\"tree\":\"unset\""), json);
        assertTrue(json.contains("\"jarSha256\":\"0000000000000000000000000000000000000000000000000000000000000000\""), json);
        assertTrue(new File(dir, "done").isFile());
    }

    @Test
    void stillWritesDoneWhenTheCollectorsCouldNotBeSetUp() throws IOException {
        File jar = new File(dir, "x.jar");
        Files.write(jar.toPath(), new byte[0]);
        new Run(dir, "2.9.3", "0123abcd", jar, null).side(Side.SERVER, null);
        String json = new String(Files.readAllBytes(new File(dir, "run.json").toPath()), StandardCharsets.UTF_8);
        assertTrue(json.contains("\"status\":\"failed\",\"collectors\":[]"), json);
        assertTrue(new File(dir, "done").isFile());
    }

    @Test
    void hashesTheJar() throws Exception {
        File jar = new File(dir, "x.jar");
        Files.write(jar.toPath(), new byte[0]);
        assertEquals("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", Run.sha256(jar));
    }
}
