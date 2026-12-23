import path from 'path';
import { app } from 'electron';
import fs from 'fs';
import { execFile } from 'child_process';
import type { IosDevice } from '../shared/types';
import { probeUsbmux } from './usbmuxProbe';
import { isValidIosUdid } from './validate';

// Two ways to reach pymobiledevice3:
//
//   resources/ios/pymobiledevice3-standalone.exe  PyInstaller --onefile bundle
//   resources/ios/.venv/Scripts/python.exe         dev-only, run as `-m pymobiledevice3`
//
// The standalone bundle is the only payload a packaged build can carry
// (extraResources filters .venv out), and it is now also the only one present
// in the repo -- the venv was removed during cleanup. So it is preferred
// whenever it exists, and the venv is only a fallback for someone who rebuilds
// it locally.
//
// Note on the old "the standalone bundle hangs" comment: that was really
// slowness. Measured through the same execFile path this module uses, the
// bundle re-extracts on every run and takes ~15s (14.5-15.9s over repeated
// runs) before returning. It completes and exits 0, but the previous 10s
// default timeout killed every call, which looks identical to a hang.
const STANDALONE_BIN = 'pymobiledevice3-standalone.exe';
const VENV_PYTHON = path.join('.venv', 'Scripts', 'python.exe');
const VENV_PACKAGE = path.join('.venv', 'Lib', 'site-packages', 'pymobiledevice3');

// Measured worst case for the onefile bundle plus headroom. The venv python
// starts in well under a second, but `developer dvt screenshot` can still be
// slow, so it gets a smaller floor rather than none.
export const PMD3_TIMEOUT_MS: Record<'standalone' | 'venv', number> = {
    standalone: 45000,
    venv: 20000,
};

/**
 * The single place a pymobiledevice3 timeout is decided.
 *
 * Exists because the timer and the error message previously read two different
 * variables: the raw optional parameter for setTimeout and the resolved value
 * for the message. With the default removed, the timer got `undefined`, which
 * Node fires immediately -- so every call failed in ~30ms while claiming a 45s
 * timeout. Returning one value keeps them in lockstep.
 */
export function resolvePmd3Timeout(backend: 'standalone' | 'venv', explicitMs?: number): number {
    return explicitMs ?? PMD3_TIMEOUT_MS[backend];
}

type Pmd3Runtime = {
    binPath: string;
    /** Args that must precede the real command, e.g. `-m pymobiledevice3`. */
    prefixArgs: string[];
    timeoutMs: number;
    /** Which backend was selected; 'missing' when neither is on disk. */
    backend: 'standalone' | 'venv' | 'missing';
};

function resolvePmd3Runtime(): Pmd3Runtime {
    const root = getIosResourcesRoot();
    const standalone = path.join(root, STANDALONE_BIN);
    const venvPython = path.join(root, VENV_PYTHON);

    // Resolved fresh on every call (not cached) so that adding or removing the
    // binary is picked up without a restart.
    if (fs.existsSync(standalone)) {
        return { binPath: standalone, prefixArgs: [], timeoutMs: PMD3_TIMEOUT_MS.standalone, backend: 'standalone' };
    }
    if (fs.existsSync(venvPython)) {
        return { binPath: venvPython, prefixArgs: ['-m', 'pymobiledevice3'], timeoutMs: PMD3_TIMEOUT_MS.venv, backend: 'venv' };
    }
    // Report the standalone path so the error message points at the file that
    // is actually expected in a packaged build.
    return { binPath: standalone, prefixArgs: [], timeoutMs: PMD3_TIMEOUT_MS.standalone, backend: 'missing' };
}

function getIosResourcesRoot(): string {
    return app.isPackaged
        ? path.join(process.resourcesPath, 'ios')
        : path.join(__dirname, '..', '..', 'resources', 'ios');
}

/** The interpreter that will actually be used, or the expected path if none. */
export function getPymobiledevicePath(): string {
    return resolvePmd3Runtime().binPath;
}

export function getIosResourcesPath(): string {
    return getIosResourcesRoot();
}

export function isPymobiledeviceInstalled(): boolean {
    const rt = resolvePmd3Runtime();
    if (rt.backend === 'missing' || !fs.existsSync(rt.binPath)) return false;
    if (rt.backend === 'venv') {
        // venv mode is only usable if the package is importable there.
        return fs.existsSync(path.join(getIosResourcesRoot(), VENV_PACKAGE));
    }
    return true;
}

// Helper: run pymobiledevice3 with args, return stdout as string.
// Throws if exit code != 0, the buffer overflows, or the process hangs
// beyond timeoutMs. execFile is used instead of spawn because it is
// better suited to single-shot commands and captures stdout/stderr in
// one place (avoids the PyInstaller --onefile shell/hang quirks seen
// with raw spawn on Windows).
export async function runPmd3(args: string[], timeoutMs?: number): Promise<string> {
    const rt = resolvePmd3Runtime();
    const binPath = rt.binPath;

    if (!fs.existsSync(binPath)) {
        throw new Error(`pymobiledevice3 executable not found at: ${binPath}`);
    }

    // One resolved value feeds both the timer and the error message.
    const backend = rt.backend === 'venv' ? 'venv' : 'standalone';
    const timeout = resolvePmd3Timeout(backend, timeoutMs);
    const command = binPath;
    const commandArgs = [...rt.prefixArgs, ...args];
    const cwd = path.dirname(binPath);

    console.log(`[iOS] Running (${rt.backend}): ${command} ${commandArgs.join(' ')}`);

    return new Promise((resolve, reject) => {
        let settled = false;

        const proc = execFile(
            command,
            commandArgs,
            {
                cwd,
                env: { ...process.env },
                windowsHide: true,
                maxBuffer: 5 * 1024 * 1024,
            },
            (error, stdout, stderr) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                console.log(`[iOS] RAW stdout:`, stdout);
                console.log(`[iOS] RAW stderr:`, stderr);
                if (error) {
                    const err = error as NodeJS.ErrnoException & { code?: string; killed?: boolean };
                    console.error('[iOS] execFile error:', error.message);
                    console.error('[iOS] execFile stderr:', stderr);
                    reject(new Error(
                        `pymobiledevice3 failed (code=${err.code ?? 'unknown'}, killed=${!!err.killed}): ` +
                        `${error.message.trim()}. Stderr: ${stderr.trim()}`
                    ));
                } else {
                    resolve(stdout.trim());
                }
            }
        );

        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try { proc.kill(); } catch { /* already exited */ }
            reject(new Error(`pymobiledevice3 timed out after ${timeout}ms. It was likely blocked or hung during extraction.`));
        }, timeout);
    });
}

// List connected iOS devices (USB only for now).
// Output of `pymobiledevice3 usbmux list` is a JSON array like:
//   [ { "Identifier": "abc123", "DeviceName": "John's iPhone",
//       "ProductType": "iPhone16,2", "ProductVersion": "17.4" } ]
//
// In-flight guard.
//
// The renderer polls devices every 3s, but a `usbmux list` through the
// onefile bundle takes ~15s. Without coalescing, every poll would spawn its
// own copy of the bundle (each re-extracting to a temp dir) and five would be
// running at once against the same USB device. Callers that arrive while a
// query is in flight share its result instead of starting a new one.
//
// The result is also reused for a short window, so back-to-back polls right
// after a completion do not each pay the full extraction cost.
const IN_FLIGHT_TTL_MS = 30000;

let inFlight: Promise<IosDevice[]> | null = null;
let lastResult: { devices: IosDevice[]; at: number } | null = null;
// Serial numbers the last pymobiledevice3 query was made for. While the cheap
// usbmux probe keeps reporting the same set, the cached names are reused.
let lastSerialsKey: string | null = null;

export async function listIosDevices(): Promise<IosDevice[]> {
    if (inFlight) return inFlight;

    // Fast path: one tiny TCP call, no process spawned.
    const serials = await probeUsbmux();
    if (serials !== null) {
        const key = serials.join('|');
        if (serials.length === 0) {
            lastSerialsKey = key;
            lastResult = { devices: [], at: Date.now() };
            return [];
        }
        if (lastResult && key === lastSerialsKey) {
            // Same phones as last time. Reuse the answer; if the last lookup
            // came back empty (e.g. not trusted yet), retry only occasionally.
            if (lastResult.devices.length > 0 || Date.now() - lastResult.at < IN_FLIGHT_TTL_MS) {
                return lastResult.devices;
            }
        }
        if (inFlight) return inFlight;
        lastSerialsKey = key;
        inFlight = queryIosDevices().finally(() => { inFlight = null; });
        return inFlight;
    }

    // Apple's usbmux service is not reachable (iTunes / Apple Devices is not
    // installed, or its service is stopped). pymobiledevice3 talks to that very
    // same service on Windows, so it cannot find a device either, and spawning
    // the ~15s onefile bundle here only burns CPU and disk (and an antivirus
    // scan) for an empty answer. Report "no devices"; the next poll probes
    // again within seconds, so a device is picked up as soon as the service is up.
    lastResult = { devices: [], at: Date.now() };
    return [];
}

async function queryIosDevices(): Promise<IosDevice[]> {
    if (!isPymobiledeviceInstalled()) {
        // Binary not present — return empty silently, no error log.
        lastResult = { devices: [], at: Date.now() };
        return [];
    }
    try {
        const output = await runPmd3(['usbmux', 'list']);

        if (!output) {
            console.warn('[iOS] Output is empty');
            lastResult = { devices: [], at: Date.now() };
            return [];
        }

        // output may have log lines before JSON — find the JSON array
        const jsonStart = output.indexOf('[');
        const jsonEnd = output.lastIndexOf(']');
        if (jsonStart === -1) {
            lastResult = { devices: [], at: Date.now() };
            return [];
        }
        const parsed = JSON.parse(output.slice(jsonStart, jsonEnd + 1));
        const devices = parsed.map((d: any) => ({
            udid: d.Identifier ?? d.udid ?? '',
            name: d.DeviceName ?? d.name ?? 'iPhone',
            productType: d.ProductType ?? '',
            iosVersion: d.ProductVersion ?? d.iosVersion ?? '',
        }));
        lastResult = { devices, at: Date.now() };
        return devices;
    } catch (err) {
        console.error('[iOS] listIosDevices error:', err);
        return [];
    }
}

/** Test seam: drop the coalescing cache. */
export function resetIosDeviceCache(): void {
    inFlight = null;
    lastResult = null;
    lastSerialsKey = null;
}

// Take a screenshot of the given iOS device.
// iOS 17+ / Developer Mode path first, iOS 14-16 fallback.
export async function takeIosScreenshot(
    udid: string,
    outputPath: string
): Promise<void> {
    if (!isValidIosUdid(udid)) throw new Error('Invalid device id');
    try {
        await runPmd3(['developer', 'dvt', 'screenshot',
            '--udid', udid, outputPath]);
    } catch {
        // iOS 14-16 fallback
        await runPmd3(['developer', 'screenshot', '--udid', udid, outputPath]);
    }
}
