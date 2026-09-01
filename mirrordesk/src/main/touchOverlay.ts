export type AdbExecutor = (args: string[]) => Promise<string>;

export interface TouchOverlayManager {
    enable(deviceId: string): Promise<boolean>;
    restore(deviceId: string): Promise<boolean>;
    restoreAll(): Promise<void>;
}

export function createTouchOverlayManager(runAdb: AdbExecutor): TouchOverlayManager {
    const originals = new Map<string, string>();

    const get = (deviceId: string) => runAdb(['-s', deviceId, 'shell', 'settings', 'get', 'system', 'show_touches']);
    const put = (deviceId: string, value: string) => runAdb(['-s', deviceId, 'shell', 'settings', 'put', 'system', 'show_touches', value]);

    return {
        async enable(deviceId) {
            let current: string;
            try {
                current = (await get(deviceId)).trim();
            } catch {
                return false;
            }
            const saved = !current || current === 'null' ? '0' : current;
            try {
                await put(deviceId, '1');
            } catch {
                return false;
            }
            originals.set(deviceId, saved);
            return true;
        },

        async restore(deviceId) {
            const saved = originals.get(deviceId);
            if (saved === undefined) return false;
            originals.delete(deviceId);
            try {
                await put(deviceId, saved);
                return true;
            } catch {
                return false;
            }
        },

        async restoreAll() {
            for (const deviceId of [...originals.keys()]) {
                await this.restore(deviceId);
            }
        },
    };
}
