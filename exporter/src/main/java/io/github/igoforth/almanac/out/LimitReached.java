package io.github.igoforth.almanac.out;

/** Thrown by a {@link Sink} once its collector has used up its time limit; the collector reports {@code partial}. */
public final class LimitReached extends RuntimeException {

    private static final long serialVersionUID = 1L;

    public LimitReached(String message) {
        super(message, null, false, false);
    }
}
