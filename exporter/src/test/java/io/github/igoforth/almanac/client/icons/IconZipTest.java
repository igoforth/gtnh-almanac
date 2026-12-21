package io.github.igoforth.almanac.client.icons;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.List;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class IconZipTest {

    @TempDir
    File dir;

    private static byte[] bytes(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }

    private static String sha256(byte[] data) throws Exception {
        StringBuilder hex = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(data)) hex.append(String.format("%02x", b & 255));
        return hex.toString();
    }

    private static byte[] read(ZipFile file, ZipEntry entry) throws IOException {
        InputStream in = file.getInputStream(entry);
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            for (int n; (n = in.read(buffer)) > 0;) out.write(buffer, 0, n);
            return out.toByteArray();
        } finally {
            in.close();
        }
    }

    private static List<ZipEntry> entries(ZipFile file) {
        List<ZipEntry> list = new ArrayList<ZipEntry>();
        for (Enumeration<? extends ZipEntry> e = file.entries(); e.hasMoreElements();) list.add(e.nextElement());
        return list;
    }

    @Test
    void writesStoredEntriesNamedBySha256OfTheirBytes() throws Exception {
        IconZip zip = new IconZip(dir);
        byte[] first = bytes("first png");
        byte[] second = bytes("second png, a little longer");
        String a = zip.add(first);
        String b = zip.add(second);
        assertEquals(sha256(first), a);
        assertEquals(sha256(second), b);
        assertTrue(a.matches("[0-9a-f]{64}"));
        zip.close();

        ZipFile file = new ZipFile(new File(dir, "icons.zip"));
        try {
            List<ZipEntry> entries = entries(file);
            assertEquals(Arrays.asList(a + ".png", b + ".png"),
                Arrays.asList(entries.get(0).getName(), entries.get(1).getName()));
            byte[][] contents = {first, second};
            for (int i = 0; i < 2; i++) {
                ZipEntry entry = entries.get(i);
                assertEquals(ZipEntry.STORED, entry.getMethod());
                assertEquals(contents[i].length, entry.getSize());
                assertEquals(contents[i].length, entry.getCompressedSize());
                CRC32 crc = new CRC32();
                crc.update(contents[i]);
                assertEquals(crc.getValue(), entry.getCrc());
                assertArrayEquals(contents[i], read(file, entry));
            }
        } finally {
            file.close();
        }
    }

    @Test
    void writesEachDistinctPngOnce() throws Exception {
        IconZip zip = new IconZip(dir);
        String a = zip.add(bytes("same"));
        String again = zip.add(bytes("same"));
        zip.add(bytes("other"));
        assertEquals(a, again);
        assertEquals(2, zip.size());
        zip.close();
        ZipFile file = new ZipFile(new File(dir, "icons.zip"));
        try {
            assertEquals(2, entries(file).size());
        } finally {
            file.close();
        }
    }

    @Test
    void writesThePartFileUntilClosedThenRenamesIt() throws Exception {
        IconZip zip = new IconZip(dir);
        zip.add(bytes("png"));
        assertTrue(new File(dir, "icons.zip.part").isFile());
        assertFalse(new File(dir, "icons.zip").exists());
        zip.close();
        assertFalse(new File(dir, "icons.zip.part").exists());
        assertTrue(new File(dir, "icons.zip").isFile());
        assertEquals(new File(dir, "icons.zip"), zip.file());
    }

    @Test
    void closingTwiceIsSafe() throws Exception {
        IconZip zip = new IconZip(dir);
        zip.add(bytes("png"));
        zip.close();
        long length = new File(dir, "icons.zip").length();
        zip.close();
        assertEquals(length, new File(dir, "icons.zip").length());
        assertFalse(new File(dir, "icons.zip.part").exists());
    }

    @Test
    void writesNoFileWithoutPngs() throws Exception {
        IconZip zip = new IconZip(dir);
        zip.close();
        zip.close();
        assertFalse(new File(dir, "icons.zip").exists());
        assertFalse(new File(dir, "icons.zip.part").exists());
    }

    @Test
    void refusesPngsOnceClosed() throws Exception {
        final IconZip zip = new IconZip(dir);
        zip.add(bytes("png"));
        zip.close();
        assertThrows(IllegalStateException.class, () -> zip.add(bytes("late")));
    }

    @Test
    void replacesAnEarlierZipAndCreatesItsDirectory() throws Exception {
        File sub = new File(dir, "client");
        IconZip first = new IconZip(sub);
        first.add(bytes("old"));
        first.close();
        IconZip second = new IconZip(sub);
        String sha = second.add(bytes("new"));
        second.close();
        ZipFile file = new ZipFile(new File(sub, "icons.zip"));
        try {
            List<ZipEntry> entries = entries(file);
            assertEquals(1, entries.size());
            assertEquals(sha + ".png", entries.get(0).getName());
        } finally {
            file.close();
        }
    }

    @Test
    void sameEntriesGiveTheSameBytes() throws Exception {
        File one = new File(dir, "one"), two = new File(dir, "two");
        for (File d : new File[] {one, two}) {
            IconZip zip = new IconZip(d);
            zip.add(bytes("a"));
            zip.add(bytes("b"));
            zip.close();
        }
        assertArrayEquals(
            Files.readAllBytes(new File(one, "icons.zip").toPath()),
            Files.readAllBytes(new File(two, "icons.zip").toPath()));
    }
}
