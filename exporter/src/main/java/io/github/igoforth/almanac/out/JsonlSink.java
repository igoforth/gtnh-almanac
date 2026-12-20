package io.github.igoforth.almanac.out;

import java.io.BufferedOutputStream;
import java.io.Closeable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.zip.GZIPOutputStream;

/**
 * Writes {@code <name>.jsonl.gz}: one record per line, gzip from {@code java.util.zip}. The file is written as
 * {@code <name>.jsonl.gz.part} and renamed when closed, so a reader never sees a half-written file (DESIGN §7).
 */
public final class JsonlSink implements Sink, Closeable {

    private final File part;
    private final File target;
    private final OutputStream out;
    private final long deadline;
    private final String limitNote;
    private final StringBuilder line = new StringBuilder(256);
    private final List<String> notes = new ArrayList<String>();
    private int rows;
    private boolean closed;

    /** A sink with no time limit. */
    public JsonlSink(File dir, String name) throws IOException {
        this(dir, name, Long.MAX_VALUE, null);
    }

    /**
     * @param deadline a {@link System#nanoTime()} value after which {@link #write} throws {@link LimitReached}, or
     *                 {@link Long#MAX_VALUE} for none
     * @param limitNote the message {@link LimitReached} carries
     */
    public JsonlSink(File dir, String name, long deadline, String limitNote) throws IOException {
        this.target = new File(dir, name + ".jsonl.gz");
        this.part = new File(dir, name + ".jsonl.gz.part");
        this.deadline = deadline;
        this.limitNote = limitNote;
        this.out = new GZIPOutputStream(new BufferedOutputStream(new FileOutputStream(part), 1 << 16), 1 << 16);
    }

    @Override
    public void write(Json.Obj record) {
        if (deadline != Long.MAX_VALUE && System.nanoTime() - deadline > 0) throw new LimitReached(limitNote);
        line.setLength(0);
        Json.write(record, line);
        line.append('\n');
        try {
            out.write(line.toString().getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new IllegalStateException("writing " + part, e);
        }
        rows++;
    }

    @Override
    public void note(String text) {
        notes.add(text);
    }

    public int rows() {
        return rows;
    }

    public List<String> notes() {
        return Collections.unmodifiableList(notes);
    }

    public File file() {
        return target;
    }

    /** Finishes the gzip stream and renames the {@code .part} file into place. */
    @Override
    public void close() throws IOException {
        if (closed) return;
        closed = true;
        out.close();
        Files.move(part.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    /** Closes without publishing: neither the {@code .part} file nor the target is left behind. */
    public void discard() {
        closed = true;
        try {
            out.close();
        } catch (IOException ignored) {
            // the file is deleted next either way
        }
        part.delete();
        target.delete();
    }
}
