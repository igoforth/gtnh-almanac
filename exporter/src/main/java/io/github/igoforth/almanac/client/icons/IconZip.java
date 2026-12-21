package io.github.igoforth.almanac.client.icons;

import java.io.BufferedOutputStream;
import java.io.Closeable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.GregorianCalendar;
import java.util.HashSet;
import java.util.Set;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * The client side's {@code icons.zip} (DESIGN §7): one STORED entry {@code <sha256>.png} per distinct PNG, shared
 * by {@code icons} and {@code fluid-icons}. It is written as {@code icons.zip.part} and renamed when closed, like
 * every raw file, so a reader never sees half of it. The file is created with the first PNG; a run that draws none
 * leaves no zip. The builder checks each entry's bytes against its name, and rejects a record whose PNG the zip
 * lacks, so a record may name a PNG only after {@link #add} returned for it.
 */
public final class IconZip implements Closeable {

    /** Every entry's timestamp: the DOS epoch in local time, so the zip's bytes do not depend on when it ran. */
    private static final long ENTRY_TIME = new GregorianCalendar(1980, 0, 1).getTimeInMillis();

    private final File part;
    private final File target;
    private final Set<String> written = new HashSet<String>();
    private ZipOutputStream out;
    private boolean closed;
    /** Set when a write failed: the stream may hold half an entry, so nothing more goes into it. */
    private IOException broken;

    public IconZip(File dir) {
        this.target = new File(dir, "icons.zip");
        this.part = new File(dir, "icons.zip.part");
    }

    public File file() {
        return target;
    }

    /**
     * Writes {@code png} as {@code <sha256>.png} unless an equal PNG is already there, and returns the sha256 as 64
     * lowercase hex digits.
     *
     * @throws IllegalStateException when the zip is already closed
     * @throws IOException when the entry cannot be written; the zip takes no more entries after that
     */
    public synchronized String add(byte[] png) throws IOException {
        if (closed) throw new IllegalStateException(target + " is already closed");
        if (broken != null) throw new IOException("an earlier write to " + part + " failed", broken);
        String sha = sha256(png);
        if (written.contains(sha)) return sha;
        try {
            if (out == null) {
                Files.createDirectories(part.getAbsoluteFile().getParentFile().toPath());
                out = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(part), 1 << 16));
            }
            CRC32 crc = new CRC32();
            crc.update(png);
            ZipEntry entry = new ZipEntry(sha + ".png");
            entry.setMethod(ZipEntry.STORED);
            entry.setSize(png.length);
            entry.setCompressedSize(png.length);
            entry.setCrc(crc.getValue());
            entry.setTime(ENTRY_TIME);
            out.putNextEntry(entry);
            out.write(png);
            out.closeEntry();
        } catch (IOException e) {
            broken = e;
            throw e;
        }
        written.add(sha);
        return sha;
    }

    /** How many distinct PNGs the zip holds. */
    public synchronized int size() {
        return written.size();
    }

    /**
     * Finishes the zip and renames {@code icons.zip.part} to {@code icons.zip}. Closing again does nothing. When the
     * zip cannot be finished, the {@code .part} file is deleted and the failure thrown, so no half-written zip is left.
     */
    @Override
    public synchronized void close() throws IOException {
        if (closed) return;
        closed = true;
        if (out == null) return;
        try {
            out.close();
        } catch (IOException e) {
            part.delete();
            throw e;
        }
        Files.move(part.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    static String sha256(byte[] bytes) {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("this JVM has no SHA-256", e);
        }
        byte[] hash = digest.digest(bytes);
        StringBuilder hex = new StringBuilder(64);
        for (byte b : hash) {
            hex.append(Character.forDigit((b >> 4) & 0xF, 16)).append(Character.forDigit(b & 0xF, 16));
        }
        return hex.toString();
    }
}
