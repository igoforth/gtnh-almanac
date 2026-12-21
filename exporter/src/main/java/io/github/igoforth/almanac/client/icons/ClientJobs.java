package io.github.igoforth.almanac.client.icons;

import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeoutException;

import net.minecraft.util.ReportedException;

import io.github.igoforth.almanac.client.ClientThread;
import io.github.igoforth.almanac.out.LimitReached;

/** How the icon collectors hand GL work to the client thread, and which throwables they never swallow. */
final class ClientJobs {

    private ClientJobs() {}

    /**
     * Runs {@code job} on the client thread and returns its result. What the job throws comes back as itself rather
     * than wrapped, so the collector's note names the real cause. The wait is bounded even when the client thread
     * is stuck ({@link ClientThread#call}).
     *
     * @param what the job, for messages: "a batch of 1024 icons"
     * @throws IllegalStateException when the client thread does not finish within {@code seconds}
     */
    static <T> T call(final Callable<T> job, final int seconds, String what) throws InterruptedException {
        try {
            return ClientThread.call(job, seconds);
        } catch (TimeoutException e) {
            throw late(what, seconds, e);
        } catch (ExecutionException e) {
            Throwable cause = e.getCause() == null ? e : e.getCause();
            if (cause instanceof RuntimeException) throw (RuntimeException) cause;
            if (cause instanceof Error) throw (Error) cause;
            throw new IllegalStateException(what + " failed on the client thread: " + cause, cause);
        } catch (InterruptedException | RuntimeException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalStateException(what + " failed on the client thread: " + e, e);
        }
    }

    private static IllegalStateException late(String what, int seconds, Throwable cause) {
        return new IllegalStateException(
            "the client thread did not finish " + what + " within " + seconds + " s; an item's renderer may hang it",
            cause);
    }

    /**
     * Rethrows what no catch-all may keep: a run's time limit, a {@link VirtualMachineError}, and an
     * {@link OutOfMemoryError} that the game's own item-drawing wrapper turned into a {@link ReportedException}.
     * A {@code StackOverflowError} inside that wrapper has already unwound and stays that item's error.
     */
    static void fatal(Throwable t) {
        if (t instanceof LimitReached) throw (LimitReached) t;
        if (t instanceof VirtualMachineError) throw (VirtualMachineError) t;
        Throwable cause = unwrap(t);
        if (cause instanceof OutOfMemoryError) throw (OutOfMemoryError) cause;
    }

    /** The crash cause of a {@link ReportedException}, which the game wraps around anything an item's drawing throws. */
    static Throwable unwrap(Throwable t) {
        if (t instanceof ReportedException) {
            try {
                Throwable cause = ((ReportedException) t).getCrashReport().getCrashCause();
                if (cause != null) return cause;
            } catch (RuntimeException ignored) {
                // the wrapper itself is what is reported then
            }
        }
        return t;
    }
}
