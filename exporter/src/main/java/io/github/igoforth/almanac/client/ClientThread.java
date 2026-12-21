package io.github.igoforth.almanac.client;

import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import net.minecraft.client.Minecraft;

/**
 * Runs work that needs the GL context or the client's GUI state on the client thread, from a collector's worker
 * thread (DESIGN §12.2). The job is queued with the game's own scheduled-task queue and the caller waits for it.
 * <p>
 * The wait is bounded even when the client thread is stuck. The game queues a task under the same lock that its
 * tick holds while it runs the queued tasks ({@code Minecraft.func_152343_a}, {@code runTick}), so queueing a job
 * while an earlier one hangs in some item's code would block without end. The job is therefore queued from a daemon
 * thread, and the caller waits at most {@code seconds} for the queueing and the job together; a stuck client thread
 * then costs one collector, and {@code run.json} and {@code done} still get written.
 */
public final class ClientThread {

    private ClientThread() {}

    /**
     * Runs {@code job} on the client thread and returns its result; runs it directly when already there.
     *
     * @throws TimeoutException when the client thread does not take and finish the job within {@code seconds}
     * @throws ExecutionException when the job throws; its cause is what the job threw
     */
    public static <T> T call(final Callable<T> job, int seconds) throws Exception {
        final Minecraft mc = Minecraft.getMinecraft();
        if (mc.func_152345_ab()) return job.call();
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds);
        FutureTask<Future<?>> handIn = new FutureTask<Future<?>>(new Callable<Future<?>>() {

            @Override
            public Future<?> call() {
                return mc.func_152343_a(job);
            }
        });
        Thread thread = new Thread(handIn, "gtnhalmanac-client-hand-in");
        thread.setDaemon(true);
        thread.start();
        Future<?> queued;
        try {
            queued = handIn.get(seconds, TimeUnit.SECONDS);
        } catch (TimeoutException e) {
            throw new TimeoutException(
                "the client thread did not take a job within " + seconds + " s; an earlier job may hang it");
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            if (cause instanceof Exception) throw (Exception) cause;
            if (cause instanceof Error) throw (Error) cause;
            throw e;
        }
        @SuppressWarnings("unchecked")
        T result = (T) queued.get(Math.max(0L, deadline - System.nanoTime()), TimeUnit.NANOSECONDS);
        return result;
    }
}
