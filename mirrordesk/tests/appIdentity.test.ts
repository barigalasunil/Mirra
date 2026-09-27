import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
    ICON_FLAVORS,
    FLAVOR_CONFIG,
    detectFlavor,
    appUserModelIdFor,
    type IconFlavor,
} from '../src/main/appIdentity';

const root = path.join(__dirname, '..');

/** Minimal reader for a top-level `key: value` pair. */
function topLevelScalar(file: string, key: string): string | undefined {
    const line = fs
        .readFileSync(path.join(root, file), 'utf8')
        .split(/\r?\n/)
        .find((l) => new RegExp(`^\\s*${key}\\s*:`).test(l));
    return line?.split(':').slice(1).join(':').trim().replace(/^['"]|['"]$/g, '');
}

/**
 * Reader for a scalar nested one level under a top-level key, e.g. the
 * `productName` inside `extraMetadata:`. Deliberately indentation-based rather
 * than a YAML parse so the test needs no new dependency.
 */
function nestedScalar(file: string, parent: string, key: string): string | undefined {
    const lines = fs
        .readFileSync(path.join(root, file), 'utf8')
        .split(/\r?\n/);
    const start = lines.findIndex((l) => new RegExp(`^${parent}\\s*:`).test(l));
    if (start === -1) return undefined;
    // The child key must be indented further than its parent.
    const child = lines
        .slice(start + 1)
        .find((l) => new RegExp(`^\\s+${key}\\s*:`).test(l) && !/^\s*#/.test(l));
    return child?.split(':').slice(1).join(':').trim().replace(/^['"]|['"]$/g, '');
}

describe('flavour table', () => {
    it('covers exactly the three documented flavours', () => {
        expect([...ICON_FLAVORS]).toEqual(['main', 'android', 'ios']);
    });

    it.each(ICON_FLAVORS)('%s: appId is a valid AppUserModelID', (flavor) => {
        const id = FLAVOR_CONFIG[flavor].appId;
        expect(id).toMatch(/^[a-z0-9][a-z0-9.-]*\.[a-z0-9][a-z0-9.-]*$/i);
        // Windows caps AppUserModelID at 128 characters.
        expect(id.length).toBeLessThanOrEqual(128);
    });

    it.each(ICON_FLAVORS)('%s: appId matches its electron-builder config', (flavor) => {
        // A mismatch would give the dev run and the packaged app separate
        // taskbar identities, breaking pinning and grouping.
        const { appId, configFile } = FLAVOR_CONFIG[flavor];
        expect(topLevelScalar(configFile, 'appId')).toBe(appId);
    });

    it.each(ICON_FLAVORS)('%s: productName matches its electron-builder config', (flavor) => {
        const { productName, configFile } = FLAVOR_CONFIG[flavor];
        expect(topLevelScalar(configFile, 'productName')).toBe(productName);
    });

    it.each(ICON_FLAVORS)('%s: win.icon points at its own generated ico', (flavor) => {
        const { iconBase, configFile } = FLAVOR_CONFIG[flavor];
        expect(topLevelScalar(configFile, 'icon')).toBe(`resources/${iconBase}.ico`);
    });

    it.each(ICON_FLAVORS)('%s: config file exists', (flavor) => {
        expect(fs.existsSync(path.join(root, FLAVOR_CONFIG[flavor].configFile))).toBe(true);
    });

    it('gives every flavour a distinct appId and productName', () => {
        const ids = ICON_FLAVORS.map((f) => FLAVOR_CONFIG[f].appId);
        const names = ICON_FLAVORS.map((f) => FLAVOR_CONFIG[f].productName);
        expect(new Set(ids).size).toBe(ids.length);
        expect(new Set(names).size).toBe(names.length);
    });

    it('uses productName as the app name in package.json, so dev resolves to main', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
        expect(detectFlavor(pkg.productName)).toBe('main');
    });

    it.each(ICON_FLAVORS)(
        '%s: extraMetadata.productName overrides package.json so the packaged app detects correctly',
        (flavor) => {
            // This is the packaged-build equivalent of the test above. The
            // `files:` glob ships mirrordesk/package.json verbatim, whose
            // productName is hardcoded to "Mirra", so without extraMetadata
            // app.getName() returns "Mirra" in all three flavours and
            // detectFlavor() collapses every packaged build to 'main' -- which
            // is what puts the wrong icon on the window.
            const { productName, configFile } = FLAVOR_CONFIG[flavor];
            expect(nestedScalar(configFile, 'extraMetadata', 'productName')).toBe(productName);
        }
    );
});

describe('detectFlavor', () => {
    it.each(ICON_FLAVORS)('resolves %s from its product name', (flavor) => {
        expect(detectFlavor(FLAVOR_CONFIG[flavor].productName)).toBe(flavor);
    });

    it('ignores case and collapses runs of whitespace', () => {
        expect(detectFlavor('  mirra ANDROID ')).toBe('android');
        expect(detectFlavor('Mirra\tiOS')).toBe('ios');
        expect(detectFlavor('Mirra   iOS')).toBe('ios');
    });

    it('falls back to the combined build for an unknown name', () => {
        // Better a slightly wrong icon than a window with no icon at all.
        expect(detectFlavor('Something Else')).toBe('main');
        expect(detectFlavor('')).toBe('main');
    });
});

describe('appUserModelIdFor', () => {
    it.each(ICON_FLAVORS)('returns the %s appId', (flavor) => {
        expect(appUserModelIdFor(flavor as IconFlavor)).toBe(FLAVOR_CONFIG[flavor].appId);
    });
});
