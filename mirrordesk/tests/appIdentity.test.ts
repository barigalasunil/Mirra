import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
    ICON_FLAVORS,
    FLAVOR_CONFIG,
    BUILDER_CONFIG_FILE,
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

    it('gives each icon variant a distinct iconBase', () => {
        // The scrcpy window needs 'icon-android' and the UxPlay window needs
        // 'icon-ios' even though only the combined app package is built, so
        // these three must never collide.
        const bases = ICON_FLAVORS.map((f) => FLAVOR_CONFIG[f].iconBase);
        expect(new Set(bases).size).toBe(bases.length);
        expect(bases).toEqual(['icon', 'icon-android', 'icon-ios']);
    });

    it.each(ICON_FLAVORS)('%s: its generated ico exists in resources/', (flavor) => {
        expect(fs.existsSync(path.join(root, 'resources', `${FLAVOR_CONFIG[flavor].iconBase}.ico`))).toBe(true);
    });
});

/**
 * Only one app package is built now (the combined one), so these assert
 * against electron-builder.yml alone. The per-flavour builder configs were
 * deleted when the split Android-only/iOS-only builds were dropped.
 */
describe('combined build config', () => {
    it('the builder config exists', () => {
        expect(fs.existsSync(path.join(root, BUILDER_CONFIG_FILE))).toBe(true);
    });

    it('appId matches the config, or the dev run and packaged app get separate taskbar identities', () => {
        const { appId } = FLAVOR_CONFIG.main;
        expect(topLevelScalar(BUILDER_CONFIG_FILE, 'appId')).toBe(appId);
    });

    it('productName matches the config', () => {
        const { productName } = FLAVOR_CONFIG.main;
        expect(topLevelScalar(BUILDER_CONFIG_FILE, 'productName')).toBe(productName);
    });

    it('win.icon points at the combined ico', () => {
        const { iconBase } = FLAVOR_CONFIG.main;
        expect(topLevelScalar(BUILDER_CONFIG_FILE, 'icon')).toBe(`resources/${iconBase}.ico`);
    });

    it('extraMetadata.productName overrides package.json so the packaged app detects correctly', () => {
        // Without this, the packaged app would report package.json's
        // productName anyway; the assertion pins the two together so the
        // packaged name cannot drift from the config.
        const { productName } = FLAVOR_CONFIG.main;
        expect(nestedScalar(BUILDER_CONFIG_FILE, 'extraMetadata', 'productName')).toBe(productName);
    });

    it('ships all three icos at runtime, not just its own', () => {
        // The mirror windows load icon-android.ico / icon-ios.ico at runtime, so
        // the combined package must carry all three even though win.icon only
        // stamps one.
        const yml = fs.readFileSync(path.join(root, BUILDER_CONFIG_FILE), 'utf8');
        for (const flavor of ICON_FLAVORS) {
            const { iconBase } = FLAVOR_CONFIG[flavor];
            expect(yml).toMatch(new RegExp(`from: resources/${iconBase}\\.ico`));
        }
    });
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
