import { describe, it, expect } from 'vitest';
import { inspectIconFile, describeIconSizes, type IconEntry } from '../src/main/iconAsset';

// Build a minimal but valid ICO so the tests do not depend on repo assets.
function buildIco(sizes: number[], opts: { planes?: number; bitCount?: number; truncate?: number } = {}): Buffer {
    const count = sizes.length;
    const header = Buffer.alloc(6 + 16 * count);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(count, 4);
    let dataOffset = header.length;
    const chunks: Buffer[] = [];
    sizes.forEach((size, i) => {
        const o = 6 + 16 * i;
        header[o] = size >= 256 ? 0 : size;
        header[o + 1] = size >= 256 ? 0 : size;
        header[o + 2] = 0;
        header[o + 3] = 0;
        header.writeUInt16LE(opts.planes ?? 1, o + 4);
        header.writeUInt16LE(opts.bitCount ?? 32, o + 6);
        header.writeUInt32LE(8, o + 8);
        header.writeUInt32LE(dataOffset, o + 12);
        chunks.push(Buffer.alloc(8));
        dataOffset += 8;
    });
    const all = Buffer.concat([header, ...chunks]);
    return opts.truncate ? all.subarray(0, opts.truncate) : all;
}

describe('inspectIconFile', () => {
    it('accepts a well-formed multi-size ICO', () => {
        const r = inspectIconFile(buildIco([16, 32, 48, 256]));

        expect(r.valid).toBe(true);
        expect(r.format).toBe('ico');
        expect(r.imageCount).toBe(4);
        expect(describeIconSizes(r.entries)).toBe('16x16, 32x32, 48x48, 256x256');
    });

    it('treats a 0 width byte as 256', () => {
        const r = inspectIconFile(buildIco([256]));
        expect(r.entries[0].width).toBe(256);
        expect(r.entries[0].height).toBe(256);
    });

    it('flags a PNG renamed to .ico', () => {
        const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
        const r = inspectIconFile(png);

        expect(r.valid).toBe(false);
        expect(r.format).toBe('png');
        expect(r.problem).toMatch(/not an ICO file/);
    });

    it('flags a JPEG renamed to .ico', () => {
        const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
        const r = inspectIconFile(jpeg);

        expect(r.valid).toBe(false);
        expect(r.format).toBe('jpeg');
    });

    it('flags a file with no recognizable container at all', () => {
        // The exact shape of the bad resources/icon.ico: pointer-like leading
        // bytes, then an ICO header at byte 32 declaring 32 images.
        const junk = Buffer.alloc(1024);
        junk.writeUInt32LE(0x00622d48, 0);
        junk.writeUInt32LE(0x00622d48, 4);
        junk.writeUInt16LE(0, 32);
        junk.writeUInt16LE(1, 34);
        junk.writeUInt16LE(32, 36);
        const r = inspectIconFile(junk);

        expect(r.valid).toBe(false);
        expect(r.format).toBe('unknown');
        // Points at the embedded header so the log can explain the failure.
        expect(r.embeddedIcoOffset).toBe(32);
    });

    it('detects an embedded header behind a zero-padded prefix', () => {
        const ico = buildIco([16, 32]);
        const r = inspectIconFile(Buffer.concat([Buffer.alloc(32), ico]));

        expect(r.valid).toBe(false);
        expect(r.embeddedIcoOffset).toBe(32);
    });

    it('ignores an embedded header whose directory does not fit', () => {
        // A count that implies a directory larger than the file is a false
        // positive, so it must not produce a misleading wrapper hint.
        const junk = Buffer.alloc(64);
        junk.writeUInt16LE(0, 32);
        junk.writeUInt16LE(1, 34);
        junk.writeUInt16LE(2000, 36);
        expect(inspectIconFile(junk).embeddedIcoOffset).toBeUndefined();
    });

    it('rejects a truncated directory', () => {
        const r = inspectIconFile(buildIco([16, 32, 48], { truncate: 20 }));

        expect(r.valid).toBe(false);
        expect(r.problem).toMatch(/truncated/);
    });

    it('rejects an entry whose data runs past the end of the file', () => {
        const ico = buildIco([16, 32]);
        // Corrupt the first entry's dwBytesInRes to something enormous.
        ico.writeUInt32LE(0xfffffff0, 6 + 8);
        const r = inspectIconFile(ico);

        expect(r.valid).toBe(false);
        expect(r.problem).toMatch(/past the end of the file/);
    });

    it('rejects an invalid plane count', () => {
        const r = inspectIconFile(buildIco([32], { planes: 20480 }));

        expect(r.valid).toBe(false);
        expect(r.problem).toMatch(/color plane count/);
    });

    it('rejects an invalid bit depth', () => {
        const r = inspectIconFile(buildIco([32], { bitCount: 65529 }));

        expect(r.valid).toBe(false);
        expect(r.problem).toMatch(/bit depth/);
    });

    it('accepts bitCount 0, which marks PNG-compressed entries', () => {
        const r = inspectIconFile(buildIco([32], { bitCount: 0 }));

        expect(r.valid).toBe(true);
        expect(r.entries[0].pngCompressed).toBe(true);
    });

    it('rejects a zero-length file and a stub', () => {
        expect(inspectIconFile(Buffer.alloc(0)).valid).toBe(false);
        expect(inspectIconFile(Buffer.alloc(3)).valid).toBe(false);
    });

    it('rejects a directory declaring zero images', () => {
        const ico = buildIco([16]);
        ico.writeUInt16LE(0, 4);
        const r = inspectIconFile(ico);

        expect(r.valid).toBe(false);
        expect(r.problem).toMatch(/0 images/);
    });

    it('reports an embedded ICO header found past byte 0', () => {
        const ico = buildIco([16]);
        const wrapper = Buffer.concat([Buffer.alloc(32), ico]);
        const r = inspectIconFile(wrapper);

        // Still invalid: LoadImageW only reads a header at offset 0.
        expect(r.valid).toBe(false);
        expect(r.format).toBe('unknown');
        expect(r.embeddedIcoOffset).toBe(32);
    });

    it('describeIconSizes is stable for an empty entry list', () => {
        expect(describeIconSizes([] as IconEntry[])).toBe('');
    });
});
