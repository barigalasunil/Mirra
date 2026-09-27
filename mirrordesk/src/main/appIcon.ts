// Single source of truth for locating and validating the app icon.
//
// Both the Electron windows (main.ts) and the native scrcpy/UxPlay windows
// (scrcpyWindow.ts) read icons through here, so each asset is inspected exactly
// once and a bad file produces one clear log line instead of a silent no-op
// deep inside LoadImageW.

import fs from 'fs';
import path from 'path';
import { inspectIconFile, describeIconSizes, type IconInspection } from './iconAsset';
import { FLAVOR_CONFIG, detectFlavor, type IconFlavor } from './appIdentity';

export interface AppIconStatus {
    /** Which flavour this status describes. */
    flavor: IconFlavor;
    /** Best asset for Electron windows. Electron accepts PNG, so this may be a .png. */
    electronPath: string | null;
    /**
     * A structurally valid .ico, which is the only thing LoadImageW accepts.
     * Null when nothing usable exists, so callers must treat it as optional.
     */
    icoPath: string | null;
    inspection: IconInspection | null;
    /** Human-readable notes about anything suspicious, for the log. */
    warnings: string[];
}

/**
 * Candidate locations for a flavour's icon, most preferred first.
 *
 * resources/app/ is canonical for packaged builds because electron-builder's
 * extraResources copies that directory verbatim into <resourcesPath>/app/ and
 * hard-fails the build if `from:` is missing, so packaging stays valid whether
 * or not the icons have been generated. The flat <resourcesPath>/<file> layout
 * and the resources/ root are accepted as fallbacks.
 */
export function appIconCandidates(baseDir: string, flavor: IconFlavor, icoOnly: boolean): string[] {
    const { iconBase } = FLAVOR_CONFIG[flavor];
    const names = icoOnly ? [`${iconBase}.ico`] : [`${iconBase}.ico`, `${iconBase}.png`];
    const out: string[] = [];
    for (const dir of ['app', '.']) {
        for (const name of names) {
            const candidate = path.join(baseDir, dir, name);
            if (!out.includes(candidate)) out.push(candidate);
        }
    }
    return out;
}

/**
 * Inspect every candidate for `flavor` under `baseDir` and pick the best
 * result. `exists` is injectable so this stays testable without the disk.
 */
export function findAppIcon(
    baseDir: string,
    flavor: IconFlavor = 'main',
    exists: (p: string) => boolean = fs.existsSync
): AppIconStatus {
    const warnings: string[] = [];

    // Prefer a real .ico, since it is the only format that serves both the
    // Electron windows and the native ones.
    const icoCandidates = appIconCandidates(baseDir, flavor, true).filter(exists);
    let icoPath: string | null = null;
    let inspection: IconInspection | null = null;

    for (const candidate of icoCandidates) {
        let result: IconInspection;
        try {
            result = inspectIconFile(fs.readFileSync(candidate));
        } catch (e) {
            warnings.push(`${candidate}: could not be read (${(e as Error).message})`);
            continue;
        }
        if (result.valid) {
            icoPath = candidate;
            inspection = result;
            break;
        }
        warnings.push(`${candidate}: ${result.problem}`);
        if (result.embeddedIcoOffset !== undefined) {
            warnings.push(
                `${candidate}: an ICO header was found at byte ${result.embeddedIcoOffset}, ` +
                'so this file wraps an icon instead of being one. LoadImageW only reads a ' +
                'header at byte 0, which is why nothing appears.'
            );
        }
    }

    // Electron-only fallback: a PNG still works for BrowserWindow.icon.
    const png = appIconCandidates(baseDir, flavor, false)
        .find((p) => p.toLowerCase().endsWith('.png') && exists(p));
    const electronPath = icoPath ?? png ?? null;

    if (icoCandidates.length === 0 && !png) {
        const { iconBase } = FLAVOR_CONFIG[flavor];
        warnings.push(`no ${iconBase}.ico or ${iconBase}.png found under ${baseDir}`);
    }

    return { flavor, electronPath, icoPath, inspection, warnings };
}

export function describeIconStatus(status: AppIconStatus, baseDir: string): string[] {
    const label = status.flavor === 'main' ? 'main window' : `${status.flavor} mirror window`;
    const lines = status.warnings.map((w) => `[window-icon] ${w}`);

    if (status.icoPath && status.inspection) {
        lines.push(
            `[window-icon] ${status.flavor}: loaded ${status.icoPath} ` +
            `(${status.inspection.imageCount} images: ${describeIconSizes(status.inspection.entries)}) ` +
            `- ${label}`
        );
    } else if (status.electronPath) {
        lines.push(
            `[window-icon] ${status.flavor}: no valid .ico under ${baseDir}; falling back to ` +
            `${status.electronPath} for Electron windows only. Native scrcpy/UxPlay windows ` +
            'cannot use a .png (LoadImageW returns NULL), so they will keep their default icons.'
        );
    } else {
        lines.push(
            `[window-icon] ${status.flavor}: no usable icon found under ${baseDir}. ` +
            `Run "npm run build:icons" to generate ${FLAVOR_CONFIG[status.flavor].iconBase}.ico ` +
            'from the SVG in resources/.'
        );
    }
    return lines;
}

const cache = new Map<IconFlavor, AppIconStatus>();

/**
 * Root of the icon search. Differs between a dev run and a packaged build:
 * __dirname is <root>/dist-main/main, so dev needs '../../resources'
 * ('../resources' would resolve to dist-main/).
 */
export function getAppIconBaseDir(): string {
    // Required lazily so this module can be imported outside a running
    // Electron process (tests, tooling) without touching `app`.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { app } = require('electron') as typeof import('electron');
    return app.isPackaged
        ? process.resourcesPath
        : path.join(__dirname, '..', '..', 'resources');
}

/** Which flavour is running, derived from the app name. */
export function getCurrentFlavor(): IconFlavor {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { app } = require('electron') as typeof import('electron');
    return detectFlavor(app.getName());
}

/** Memoized, Electron-aware entry point for one flavour. */
export function getAppIconStatus(flavor: IconFlavor = getCurrentFlavor()): AppIconStatus {
    const cached = cache.get(flavor);
    if (cached) return cached;

    const baseDir = getAppIconBaseDir();
    const status = findAppIcon(baseDir, flavor);
    cache.set(flavor, status);

    for (const line of describeIconStatus(status, baseDir)) {
        if (line.includes('loaded ')) console.log(line);
        else console.warn(line);
    }
    return status;
}

/** Test seam: forget memoized results. */
export function resetAppIconStatusCache(): void {
    cache.clear();
}
