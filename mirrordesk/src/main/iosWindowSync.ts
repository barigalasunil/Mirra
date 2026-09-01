export interface IosWindowSyncOptions {
    intervalMs?: number;
    maxAttempts?: number;
    minResizeGapMs?: number;
}

export interface IosWindowSyncHandlers {
    raise: () => boolean | void;
    resize: () => void;
}

export interface IosWindowSync {
    start(): void;
    stop(): void;
    notifyClientConnected(): void;
    readonly active: boolean;
    readonly connected: boolean;
}

export function createIosWindowSync(options: IosWindowSyncOptions, handlers: IosWindowSyncHandlers): IosWindowSync {
    const intervalMs = options.intervalMs ?? 1000;
    const maxAttempts = options.maxAttempts ?? 30;
    const minResizeGapMs = options.minResizeGapMs ?? 500;

    let timer: ReturnType<typeof setInterval> | null = null;
    let attempts = 0;
    let clientConnected = false;
    let lastResizeAt = -Infinity;

    const debouncedResize = (): void => {
        const now = Date.now();
        if (now - lastResizeAt < minResizeGapMs) return;
        lastResizeAt = now;
        handlers.resize();
    };

    const tick = (): void => {
        if (clientConnected) return;
        attempts++;
        if (attempts > maxAttempts) {
            stop();
            return;
        }
        if (handlers.raise()) debouncedResize();
    };

    function stop(): void {
        if (timer !== null) {
            clearInterval(timer);
            timer = null;
        }
    }

    return {
        start() {
            stop();
            attempts = 0;
            clientConnected = false;
            lastResizeAt = -Infinity;
            timer = setInterval(tick, intervalMs);
        },
        stop,
        notifyClientConnected() {
            clientConnected = true;
            stop();
            if (handlers.raise()) debouncedResize();
        },
        get active() {
            return timer !== null;
        },
        get connected() {
            return clientConnected;
        },
    };
}
