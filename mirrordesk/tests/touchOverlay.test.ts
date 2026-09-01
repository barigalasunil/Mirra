import { describe, it, expect } from 'vitest';
import { createTouchOverlayManager, AdbExecutor } from '../src/main/touchOverlay';

interface Call {
    args: string[];
}

function makeFakeAdb(outputs: Record<string, string> = {}, failOn?: (args: string[]) => boolean) {
    const calls: Call[] = [];
    const executor: AdbExecutor = async (args) => {
        calls.push({ args: [...args] });
        if (failOn && failOn(args)) throw new Error('adb failed');
        const sub = args[args.length - 1];
        if (args[0] === 'shell' && args[1] === 'get' && args[2] === 'system' && args[3] === 'show_touches') {
            return outputs.current ?? '0';
        }
        void sub;
        return '';
    };
    return { calls, executor };
}

describe('touchOverlayManager.enable', () => {
    it('reads the current value, saves it, and turns show_touches on', async () => {
        const fake = makeFakeAdb({ current: '0' });
        const mgr = createTouchOverlayManager(fake.executor);

        const ok = await mgr.enable('deviceA');

        expect(ok).toBe(true);
        expect(fake.calls).toEqual([
            { args: ['-s', 'deviceA', 'shell', 'settings', 'get', 'system', 'show_touches'] },
            { args: ['-s', 'deviceA', 'shell', 'settings', 'put', 'system', 'show_touches', '1'] },
        ]);
    });

    it('returns false and touches nothing when reading fails', async () => {
        const fake = makeFakeAdb({}, (args) => args.includes('get'));
        const mgr = createTouchOverlayManager(fake.executor);

        const ok = await mgr.enable('deviceA');

        expect(ok).toBe(false);
        expect(fake.calls.some(c => c.args.includes('put'))).toBe(false);
    });

    it('treats a null setting as 0 so restore does not write garbage', async () => {
        const fake = makeFakeAdb({ current: 'null' });
        const mgr = createTouchOverlayManager(fake.executor);

        await mgr.enable('deviceA');
        await mgr.restore('deviceA');

        const restorePut = fake.calls.filter(c => c.args.includes('put')).pop();
        expect(restorePut?.args[7]).toBe('0');
    });

    it('re-enabling re-reads the live value instead of trusting stale state', async () => {
        let current = '0';
        const fake = makeFakeAdb();
        const executor: AdbExecutor = async (args) => {
            const r = await fake.executor(args);
            if (args.includes('get')) return current;
            if (args.includes('put') && args.includes('show_touches')) {
                current = args[args.length - 1];
            }
            return r;
        };
        const mgr = createTouchOverlayManager(executor);

        await mgr.enable('deviceA');
        // someone else flips it off mid-session
        current = '0';
        await mgr.enable('deviceA');
        await mgr.restore('deviceA');

        const lastPut = fake.calls.filter(c => c.args.includes('put')).pop();
        expect(lastPut?.args[7]).toBe('0');
    });
});

describe('touchOverlayManager.restore', () => {
    it('puts back the saved value and forgets the device', async () => {
        const fake = makeFakeAdb({ current: '0' });
        const mgr = createTouchOverlayManager(fake.executor);

        await mgr.enable('deviceA');
        const ok = await mgr.restore('deviceA');

        expect(ok).toBe(true);
        const putCalls = fake.calls.filter(c => c.args.includes('put'));
        expect(putCalls).toEqual([
            { args: ['-s', 'deviceA', 'shell', 'settings', 'put', 'system', 'show_touches', '1'] },
            { args: ['-s', 'deviceA', 'shell', 'settings', 'put', 'system', 'show_touches', '0'] },
        ]);

        // second restore is a no-op, no extra adb traffic
        const ok2 = await mgr.restore('deviceA');
        expect(ok2).toBe(false);
        expect(fake.calls.filter(c => c.args.includes('put')).length).toBe(2);
    });

    it('makes no adb call when nothing was saved', async () => {
        const fake = makeFakeAdb();
        const mgr = createTouchOverlayManager(fake.executor);

        const ok = await mgr.restore('unknownDevice');

        expect(ok).toBe(false);
        expect(fake.calls.length).toBe(0);
    });

    it('still forgets the device when the restore command fails', async () => {
        const fake = makeFakeAdb({ current: '0' }, (args) => args.includes('put'));
        const mgr = createTouchOverlayManager(fake.executor);

        await mgr.enable('deviceA'); // enable's put fails too, but get succeeded
        const ok = await mgr.restore('deviceA');

        expect(ok).toBe(false);
        // entry cleared despite failure: a later enable starts from a fresh read
        const ok2 = await mgr.restore('deviceA');
        expect(ok2).toBe(false);
    });
});

describe('touchOverlayManager.restoreAll', () => {
    it('restores every tracked device and forgets them all', async () => {
        const fake = makeFakeAdb({ current: '0' });
        const mgr = createTouchOverlayManager(fake.executor);

        await mgr.enable('deviceA');
        await mgr.enable('deviceB');
        await mgr.restoreAll();

        // each device gets exactly one restore put back to its saved value '0'
        const restorePuts = fake.calls
            .filter(c => c.args.includes('put') && c.args[7] === '0')
            .map(c => c.args[1]);
        expect(restorePuts.sort()).toEqual(['deviceA', 'deviceB']);
        expect(await mgr.restore('deviceA')).toBe(false);
        expect(await mgr.restore('deviceB')).toBe(false);
    });
});
