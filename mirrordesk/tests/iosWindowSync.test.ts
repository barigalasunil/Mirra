import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createIosWindowSync } from '../src/main/iosWindowSync';

describe('iosWindowSync', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('raises and resizes on every tick until max attempts, then stops', () => {
        const raise = vi.fn(() => true);
        const resize = vi.fn();
        const sync = createIosWindowSync({ intervalMs: 1000, maxAttempts: 3 }, { raise, resize });

        sync.start();
        vi.advanceTimersByTime(3000);

        expect(raise).toHaveBeenCalledTimes(3);
        expect(resize).toHaveBeenCalledTimes(3);
        // the stopping tick itself raises nothing
        vi.advanceTimersByTime(1000);
        expect(sync.active).toBe(false);

        vi.advanceTimersByTime(10000);
        expect(raise).toHaveBeenCalledTimes(3);
    });

    it('does not resize when the window could not be raised', () => {
        const raise = vi.fn(() => false);
        const resize = vi.fn();
        const sync = createIosWindowSync({ intervalMs: 1000, maxAttempts: 5 }, { raise, resize });

        sync.start();
        vi.advanceTimersByTime(3000);

        expect(raise).toHaveBeenCalledTimes(3);
        expect(resize).toHaveBeenCalledTimes(0);
    });

    it('stops ticking once the client connects; final resize yields to the debounce gap', () => {
        const raise = vi.fn(() => true);
        const resize = vi.fn();
        const sync = createIosWindowSync({ intervalMs: 1000, maxAttempts: 30 }, { raise, resize });

        sync.start();
        vi.advanceTimersByTime(2000); // two ticks, last resize at t=2000
        expect(raise).toHaveBeenCalledTimes(2);

        sync.notifyClientConnected();

        // final raise happens right away...
        expect(raise).toHaveBeenCalledTimes(3);
        expect(sync.connected).toBe(true);
        expect(sync.active).toBe(false);
        // ...but the resize is swallowed: a tick resized <500ms ago and the
        // window already has the correct dimensions. That swallow is the
        // protection against the double-SetWindowPos crash.
        expect(resize).toHaveBeenCalledTimes(2);

        // no further ticks ever fire
        vi.advanceTimersByTime(30000);
        expect(raise).toHaveBeenCalledTimes(3);
        expect(resize).toHaveBeenCalledTimes(2);
    });

    it('performs the connect-time resize when the debounce gap has elapsed', () => {
        const raise = vi.fn(() => true);
        const resize = vi.fn();
        const sync = createIosWindowSync({ intervalMs: 1000, maxAttempts: 30 }, { raise, resize });

        sync.start();
        vi.advanceTimersByTime(2000); // last resize at t=2000
        vi.advanceTimersByTime(600); // quiet period, t=2600

        sync.notifyClientConnected();

        expect(resize).toHaveBeenCalledTimes(3);
    });

    it('debounces resizes closer together than the minimum gap', () => {
        const raise = vi.fn(() => true);
        const resize = vi.fn();
        const sync = createIosWindowSync(
            { intervalMs: 50, maxAttempts: 100, minResizeGapMs: 500 },
            { raise, resize }
        );

        sync.start();
        vi.advanceTimersByTime(2000); // 40 ticks at t=50..2000

        // allowed at t=50, then not before t=550, 1050, 1550
        expect(resize).toHaveBeenCalledTimes(4);
        expect(raise).toHaveBeenCalledTimes(40);
    });

    it('start() begins a fresh session after a previous one ended connected', () => {
        const raise = vi.fn(() => true);
        const resize = vi.fn();
        const sync = createIosWindowSync({ intervalMs: 1000, maxAttempts: 30 }, { raise, resize });

        sync.start();
        sync.notifyClientConnected();
        expect(sync.connected).toBe(true);

        sync.start();

        expect(sync.connected).toBe(false);
        expect(sync.active).toBe(true);

        // fresh session ticks again from zero
        vi.advanceTimersByTime(1000);
        expect(raise).toHaveBeenCalledTimes(2); // 1 connect-final + 1 fresh tick
    });

    it('stop() halts ticking without marking the client connected', () => {
        const raise = vi.fn(() => true);
        const resize = vi.fn();
        const sync = createIosWindowSync({ intervalMs: 1000, maxAttempts: 30 }, { raise, resize });

        sync.start();
        vi.advanceTimersByTime(1000);
        sync.stop();

        vi.advanceTimersByTime(10000);
        expect(raise).toHaveBeenCalledTimes(1);
        expect(sync.connected).toBe(false);
        expect(sync.active).toBe(false);
    });

    it('notifyClientConnected() is safe even when never started', () => {
        const raise = vi.fn(() => true);
        const resize = vi.fn();
        const sync = createIosWindowSync({}, { raise, resize });

        expect(() => sync.notifyClientConnected()).not.toThrow();
        expect(sync.connected).toBe(true);
    });
});
