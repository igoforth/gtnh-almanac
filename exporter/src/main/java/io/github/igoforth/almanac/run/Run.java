package io.github.igoforth.almanac.run;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.JsonlSink;
import io.github.igoforth.almanac.out.LimitReached;
import io.github.igoforth.almanac.server.Chisel;
import io.github.igoforth.almanac.server.Crafting;
import io.github.igoforth.almanac.server.Fluids;
import io.github.igoforth.almanac.server.GregtechMaps;
import io.github.igoforth.almanac.server.Mods;
import io.github.igoforth.almanac.server.OreDict;
import io.github.igoforth.almanac.server.Smelting;

/**
 * The export run of one side (DESIGN §3, §7, §12.2). Properties:
 * <ul>
 * <li>{@code almanac.out}: the side's raw directory; without it the mod does nothing;</li>
 * <li>{@code almanac.release} and {@code almanac.exporterTree}: copied into {@code run.json};</li>
 * <li>{@code almanac.only}: comma-separated collector ids; the others are neither run nor reported;</li>
 * <li>{@code almanac.limit.<id>}: seconds after which that collector stops and reports {@code partial}.</li>
 * </ul>
 * The server writes {@code ready} on {@code FMLServerStartedEvent}, runs its collectors on a non-daemon worker
 * thread, then writes {@code run.json} and finally {@code done}, and keeps running for the client. The client's
 * driver ({@code client.ClientDriver}) does the same once NEI is ready, then closes the game.
 */
public final class Run {

    public static final Logger LOG = LogManager.getLogger("gtnhalmanac");

    /** {@code RAW_FORMAT} in {@code packages/schema/src/raw/run.ts}. */
    public static final int FORMAT = 1;

    private static final DateTimeFormatter TIMESTAMP = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSSXXX");
    private static final String NO_JAR = "0000000000000000000000000000000000000000000000000000000000000000";
    static final String UNSET = "unset";

    private final File out;
    private final String release;
    private final String tree;
    private final File jar;
    private final Set<String> only;
    private final AtomicBoolean started = new AtomicBoolean();
    /** The run's language, {@code run.json}'s {@code lang}: en_US on the server, the game's on the client. */
    private volatile String lang = "en_US";
    /** Why the run as a whole failed, when something outside a collector went wrong. */
    private volatile String failure;

    Run(File out, String release, String tree, File jar, Set<String> only) {
        this.out = out;
        this.release = release;
        this.tree = tree;
        this.jar = jar;
        this.only = only;
    }

    /** The configured run, or {@code null} when {@code almanac.out} is not set and the mod stays inert. */
    public static Run fromProperties(File jar) {
        String out = System.getProperty("almanac.out");
        if (out == null || out.isEmpty()) return null;
        return new Run(
            new File(out),
            System.getProperty("almanac.release"),
            System.getProperty("almanac.exporterTree"),
            jar,
            parseOnly(System.getProperty("almanac.only")));
    }

    static Set<String> parseOnly(String value) {
        if (value == null) return null;
        Set<String> ids = new LinkedHashSet<String>();
        for (String id : value.split(",")) {
            if (!id.trim().isEmpty()) ids.add(id.trim());
        }
        return ids;
    }

    /** The server collectors, in run order. */
    static List<Collector> serverCollectors() {
        return Arrays.asList(
            new Mods(Side.SERVER),
            new Fluids(),
            new OreDict(),
            new GregtechMaps(),
            new Crafting(),
            new Smelting(),
            new Chisel());
    }

    public File out() {
        return out;
    }

    public void lang(String lang) {
        this.lang = lang;
    }

    public String lang() {
        return lang;
    }

    /** Marks the whole run failed; {@code run.json} says {@code status: "failed"} and the log says why. */
    public void fail(String reason) {
        LOG.error("almanac: the run fails: {}", reason);
        failure = reason;
    }

    /** Writes an empty marker file such as {@code ready} into the side's directory. */
    public void marker(String name) throws IOException {
        Files.createDirectories(out.toPath());
        Files.write(new File(out, name).toPath(), new byte[0]);
    }

    /** Whether {@code almanac.only} lets this collector run. */
    public boolean wanted(String id) {
        return only == null || only.contains(id);
    }

    /** Writes {@code ready} and starts the server collectors on a non-daemon worker thread. */
    public void serverStarted() {
        if (!started.compareAndSet(false, true)) return;
        try {
            Files.createDirectories(out.toPath());
            Files.write(new File(out, "ready").toPath(), new byte[0]);
        } catch (IOException e) {
            LOG.error("almanac: cannot write {}", new File(out, "ready"), e);
            return;
        }
        Thread worker = new Thread(new Runnable() {

            @Override
            public void run() {
                List<Collector> collectors = null;
                try {
                    collectors = serverCollectors();
                } catch (Throwable t) {
                    LOG.error("almanac: cannot set up the server collectors", t);
                }
                side(Side.SERVER, collectors);
            }
        }, "gtnhalmanac-server");
        worker.setDaemon(false);
        worker.start();
    }

    /**
     * Runs {@code collectors} (filtered by {@code almanac.only}) and writes {@code run.json}, then {@code done}, even
     * when something fails, so the harness never waits for a side that has stopped. {@code null} collectors (they
     * could not be set up) make a failed run.
     */
    public void side(Side side, List<Collector> collectors) {
        side(side, collectors, null);
    }

    /**
     * As {@link #side(Side, List)}, with {@code last} run after the collectors and before {@code run.json}, for work
     * that must be finished before the side counts (closing an output several collectors share). If it throws, the
     * run fails.
     */
    public void side(Side side, List<Collector> collectors, Runnable last) {
        String startedAt = now();
        List<Report> reports = new ArrayList<Report>();
        boolean ok = collectors != null;
        if (collectors == null) collectors = new ArrayList<Collector>();
        try {
            for (Collector c : collectors) {
                if (c.side() != side || !wanted(c.id())) continue;
                Report report = collect(c, out, c.limitedByRun() ? limitSeconds(c.id()) : -1);
                LOG.info(
                    "almanac: {} {} with {} rows in {} ms {}",
                    report.id,
                    report.status,
                    Integer.valueOf(report.rows),
                    Long.valueOf(report.ms),
                    report.notes);
                reports.add(report);
            }
        } catch (Throwable t) {
            ok = false;
            LOG.error("almanac: the {} run stopped", side, t);
        }
        if (last != null) {
            try {
                last.run();
            } catch (Throwable t) {
                LOG.error("almanac: finishing the {} run failed", side, t);
                fail("finishing the " + (side == Side.SERVER ? "server" : "client") + " run threw " + t);
            }
        }
        if (failure != null) ok = false;
        if (release == null || release.isEmpty() || tree == null || tree.isEmpty()) {
            ok = false;
            LOG.error("almanac: almanac.release and almanac.exporterTree must both be set; run.json says \"unset\"");
        }
        String jarSha256 = NO_JAR;
        try {
            jarSha256 = sha256(jar);
        } catch (Exception e) {
            ok = false;
            LOG.error("almanac: cannot hash the exporter jar {}", jar, e);
        }
        try {
            Json.Obj run = runJson(side, jarSha256, startedAt, now(), ok, reports);
            writeAtomically(new File(out, "run.json"), run.toString() + "\n");
        } catch (Throwable t) {
            LOG.error("almanac: cannot write run.json", t);
        } finally {
            try {
                Files.write(new File(out, "done").toPath(), new byte[0]);
            } catch (IOException e) {
                LOG.error("almanac: cannot write done", e);
            }
        }
    }

    Json.Obj runJson(Side side, String jarSha256, String startedAt, String finishedAt, boolean ok,
        List<Report> reports) {
        List<Object> collectors = Json.arr();
        for (Report r : reports) collectors.add(r.toJson());
        return Json.obj()
            .put("side", side == Side.SERVER ? "server" : "client")
            .put("format", Integer.valueOf(FORMAT))
            .put("exporter", Json.obj().put("tree", orUnset(tree)).put("jarSha256", jarSha256))
            .put("java", System.getProperty("java.version"))
            .put("lang", lang)
            .put("release", orUnset(release))
            .put("startedAt", startedAt)
            .put("finishedAt", finishedAt)
            .put("status", ok ? "ok" : "failed")
            .put("collectors", collectors);
    }

    /** What one collector did: one entry of {@code run.json}'s {@code collectors}. */
    static final class Report {

        final String id;
        final String status;
        final int rows;
        final long ms;
        final List<String> notes;

        Report(String id, String status, int rows, long ms, List<String> notes) {
            this.id = id;
            this.status = status;
            this.rows = rows;
            this.ms = ms;
            this.notes = notes;
        }

        Json.Obj toJson() {
            List<Object> lines = Json.arr();
            lines.addAll(notes);
            return Json.obj()
                .put("id", id)
                .put("status", status)
                .put("rows", Integer.valueOf(rows))
                .put("ms", Long.valueOf(ms))
                .put("notes", lines);
        }
    }

    /**
     * Runs one collector into {@code <dir>/<file>.jsonl.gz} and decides its status. Nothing it throws escapes, so a
     * failed collector leaves the others running.
     *
     * @param limitSeconds the time limit, or a negative number for none
     */
    static Report collect(Collector c, File dir, double limitSeconds) {
        long start = System.nanoTime();
        String id = c.id();
        List<String> notes = new ArrayList<String>();
        boolean present;
        try {
            present = c.present();
        } catch (Throwable t) {
            LOG.error("almanac: {} could not tell whether it is present", id, t);
            notes.add(threw(t));
            return new Report(id, "failed", 0, millisSince(start), notes);
        }
        if (!present) {
            notes.add("the mod or classes it reads are not loaded");
            return new Report(id, "absent", 0, millisSince(start), notes);
        }
        long deadline = limitSeconds < 0 ? Long.MAX_VALUE : start + (long) (limitSeconds * 1e9);
        String limitNote = "stopped at its time limit of " + seconds(limitSeconds) + " s (almanac.limit." + id + ")";
        JsonlSink sink;
        try {
            sink = new JsonlSink(dir, c.file(), deadline, limitNote);
        } catch (Throwable t) {
            LOG.error("almanac: cannot open the output of {}", id, t);
            notes.add(threw(t));
            return new Report(id, "failed", 0, millisSince(start), notes);
        }
        String status = "complete";
        try {
            c.collect(sink);
        } catch (LimitReached limit) {
            status = "partial";
            notes.add(limit.getMessage());
        } catch (Throwable t) {
            LOG.error("almanac: {} threw after {} rows", id, Integer.valueOf(sink.rows()), t);
            status = sink.rows() > 0 ? "partial" : "failed";
            notes.add(threw(t));
        }
        if ("failed".equals(status)) {
            // A failed collector publishes no file, like an absent one.
            sink.discard();
        } else {
            try {
                sink.close();
            } catch (Throwable t) {
                LOG.error("almanac: cannot close the output of {}", id, t);
                status = "failed";
                notes.add(threw(t));
                sink.discard();
            }
        }
        List<String> all = new ArrayList<String>(sink.notes());
        all.addAll(notes);
        return new Report(id, status, sink.rows(), millisSince(start), all);
    }

    public static double limitSeconds(String id) {
        String value = System.getProperty("almanac.limit." + id);
        if (value == null) return -1;
        try {
            double seconds = Double.parseDouble(value.trim());
            if (seconds >= 0 && !Double.isInfinite(seconds)) return seconds;
        } catch (NumberFormatException ignored) {}
        LOG.warn("almanac: ignoring almanac.limit.{}={}: not a number of seconds", id, value);
        return -1;
    }

    private static String seconds(double value) {
        return value == Math.rint(value) ? Long.toString((long) value) : Double.toString(value);
    }

    static String threw(Throwable t) {
        StackTraceElement[] trace = t.getStackTrace();
        return "threw " + t + (trace.length > 0 ? " at " + trace[0] : "");
    }

    private static long millisSince(long start) {
        return (System.nanoTime() - start) / 1000000L;
    }

    /** {@code "unset"} for a missing property, so a misconfigured run still parses and shows its failed status. */
    private static String orUnset(String value) {
        return value == null || value.isEmpty() ? UNSET : value;
    }

    static String now() {
        return OffsetDateTime.now(ZoneOffset.UTC).format(TIMESTAMP);
    }

    static String sha256(File file) throws IOException, NoSuchAlgorithmException {
        if (file == null || !file.isFile()) throw new IOException("not a jar file: " + file);
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        InputStream in = new FileInputStream(file);
        try {
            byte[] buffer = new byte[1 << 16];
            for (int n; (n = in.read(buffer)) > 0;) digest.update(buffer, 0, n);
        } finally {
            in.close();
        }
        StringBuilder hex = new StringBuilder(64);
        for (byte b : digest.digest()) {
            hex.append(Character.forDigit((b >> 4) & 0xF, 16)).append(Character.forDigit(b & 0xF, 16));
        }
        return hex.toString();
    }

    private static void writeAtomically(File target, String text) throws IOException {
        File part = new File(target.getPath() + ".part");
        Files.write(part.toPath(), text.getBytes(StandardCharsets.UTF_8));
        Files.move(part.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }
}
