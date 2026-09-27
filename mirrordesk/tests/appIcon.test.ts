import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { findAppIcon, appIconCandidates, describeIconStatus } from '../src/main/appIcon';
import { FLAVOR_CONFIG, ICON_FLAVORS } from '../src/main/appIdentity';

let root: string;

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'mirra-icon-'));
});
afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
});

function makeIco(sizes: number[]): Buffer {
    const header = Buffer.alloc(6 + 16 * sizes.length);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(sizes.length, 4);
    let off = header.length;
    sizes.forEach((size, i) => {
        const o = 6 + 16 * i;
        header[o] = size >= 256 ? 0 : size;
        header[o + 1] = size >= 256 ? 0 : size;
        header.writeUInt16LE(1, o + 4);
        header.writeUInt16LE(32, o + 6);
        header.writeUInt32LE(8, o + 8);
        header.writeUInt32LE(off, o + 12);
        off += 8;
    });
    return Buffer.concat([header, ...sizes.map(() => Buffer.alloc(8))]);
}

describe('appIconCandidates', () => {
    it('uses the flavour icon stem, preferring resources/app over the root', () => {
        expect(appIconCandidates('/base', 'main', false)).toEqual([
            path.join('/base', 'app', 'icon.ico'),
            path.join('/base', 'app', 'icon.png'),
            path.join('/base', 'icon.ico'),
            path.join('/base', 'icon.png'),
        ]);
    });

    it('resolves a distinct stem per flavour', () => {
        expect(appIconCandidates('/base', 'android', true)[0]).toBe(path.join('/base', 'app', 'icon-android.ico'));
        expect(appIconCandidates('/base', 'ios', true)[0]).toBe(path.join('/base', 'app', 'icon-ios.ico'));
    });

    it('icoOnly omits every png candidate', () => {
        expect(appIconCandidates('/base', 'main', true).every((p) => p.endsWith('.ico'))).toBe(true);
    });
});

describe('findAppIcon', () => {
    it('reports no icon when the directory is empty', () => {
        const s = findAppIcon(root, 'main');

        expect(s.flavor).toBe('main');
        expect(s.electronPath).toBeNull();
        expect(s.icoPath).toBeNull();
        expect(s.warnings.join(' ')).toMatch(/no icon\.ico or icon\.png found/);
    });

    it('accepts a valid ico in resources/app', () => {
        fs.mkdirSync(path.join(root, 'app'));
        const ico = path.join(root, 'app', 'icon.ico');
        fs.writeFileSync(ico, makeIco([16, 32, 48, 256]));

        const s = findAppIcon(root, 'main');
        expect(s.icoPath).toBe(ico);
        expect(s.electronPath).toBe(ico);
        expect(s.warnings).toEqual([]);
        expect(s.inspection?.imageCount).toBe(4);
    });

    it('picks the flavour-specific ico and ignores the other flavours', () => {
        // All three generated, as they are in the real repo.
        fs.writeFileSync(path.join(root, 'icon.ico'), makeIco([16]));
        fs.writeFileSync(path.join(root, 'icon-android.ico'), makeIco([16, 32]));
        fs.writeFileSync(path.join(root, 'icon-ios.ico'), makeIco([16, 32, 48]));

        expect(findAppIcon(root, 'android').icoPath).toBe(path.join(root, 'icon-android.ico'));
        expect(findAppIcon(root, 'ios').icoPath).toBe(path.join(root, 'icon-ios.ico'));
        expect(findAppIcon(root, 'main').icoPath).toBe(path.join(root, 'icon.ico'));
    });

    it('does not fall back to another flavour when its own ico is missing', () => {
        // The android mirror window must never wear the main icon by accident.
        fs.writeFileSync(path.join(root, 'icon.ico'), makeIco([16]));

        const s = findAppIcon(root, 'android');
        expect(s.icoPath).toBeNull();
        expect(s.electronPath).toBeNull();
    });

    it('rejects a malformed ico and names the reason', () => {
        // Reproduces the real defect: a file that is not an ICO at all.
        const bad = Buffer.alloc(512);
        bad.writeUInt32LE(0x00622d48, 0);
        fs.writeFileSync(path.join(root, 'icon.ico'), bad);

        const s = findAppIcon(root, 'main');
        expect(s.icoPath).toBeNull();
        expect(s.warnings.join(' ')).toMatch(/not an ICO file/);
    });

    it('explains a wrapper whose real ICO header sits past byte 0', () => {
        const wrapped = Buffer.concat([Buffer.alloc(32), makeIco([16])]);
        fs.writeFileSync(path.join(root, 'icon.ico'), wrapped);

        const s = findAppIcon(root, 'main');
        expect(s.icoPath).toBeNull();
        expect(s.warnings.join(' ')).toMatch(/wraps an icon/);
    });

    it('falls back to a png for Electron only, never exposing it as an ico', () => {
        fs.writeFileSync(path.join(root, 'icon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

        const s = findAppIcon(root, 'main');
        expect(s.icoPath).toBeNull();
        expect(s.electronPath).toBe(path.join(root, 'icon.png'));
    });

    it('prefers a valid ico in app/ over a root ico', () => {
        fs.mkdirSync(path.join(root, 'app'));
        fs.writeFileSync(path.join(root, 'icon.ico'), makeIco([16]));
        const appIco = path.join(root, 'app', 'icon.ico');
        fs.writeFileSync(appIco, makeIco([16, 32]));

        expect(findAppIcon(root, 'main').icoPath).toBe(appIco);
    });

    it('skips a broken ico and still uses a valid root ico', () => {
        fs.mkdirSync(path.join(root, 'app'));
        fs.writeFileSync(path.join(root, 'app', 'icon.ico'), Buffer.alloc(64));
        const rootIco = path.join(root, 'icon.ico');
        fs.writeFileSync(rootIco, makeIco([16]));

        const s = findAppIcon(root, 'main');
        expect(s.icoPath).toBe(rootIco);
        expect(s.warnings.join(' ')).toMatch(/app/);
    });

    it('survives an unreadable candidate without throwing', () => {
        // A directory named icon.ico makes readFileSync fail with EISDIR.
        fs.mkdirSync(path.join(root, 'icon.ico'));
        const s = findAppIcon(root, 'main');

        expect(s.icoPath).toBeNull();
        expect(s.warnings.join(' ')).toMatch(/could not be read/);
    });
});

describe('describeIconStatus', () => {
    it('logs a clear success line with the image sizes', () => {
        fs.mkdirSync(path.join(root, 'app'));
        fs.writeFileSync(path.join(root, 'app', 'icon.ico'), makeIco([16, 32, 256]));
        const lines = describeIconStatus(findAppIcon(root, 'main'), root);

        expect(lines.join('\n')).toMatch(/main: loaded .*app.*icon\.ico \(3 images: 16x16, 32x32, 256x256\)/);
    });

    it('names the flavour in the success line', () => {
        fs.writeFileSync(path.join(root, 'icon-android.ico'), makeIco([16]));
        fs.writeFileSync(path.join(root, 'icon-ios.ico'), makeIco([16]));

        expect(describeIconStatus(findAppIcon(root, 'android'), root).join('\n')).toMatch(/android: loaded/);
        expect(describeIconStatus(findAppIcon(root, 'ios'), root).join('\n')).toMatch(/ios: loaded/);
    });

    it('warns that a png cannot reach the native windows', () => {
        fs.writeFileSync(path.join(root, 'icon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        expect(describeIconStatus(findAppIcon(root, 'main'), root).join('\n'))
            .toMatch(/cannot use a \.png/);
    });

    it('tells the user how to generate a missing icon', () => {
        const text = describeIconStatus(findAppIcon(root, 'ios'), root).join('\n');
        expect(text).toMatch(/npm run build:icons/);
        expect(text).toMatch(/icon-ios\.ico/);
    });

    it.each(ICON_FLAVORS)('references the right icon stem for %s', (flavor) => {
        const text = describeIconStatus(findAppIcon(root, flavor), root).join('\n');
        expect(text).toContain(FLAVOR_CONFIG[flavor].iconBase);
    });
});
