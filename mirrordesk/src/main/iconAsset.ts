// Pure validator for Windows icon assets.
//
// Exists because a bad icon fails completely silently: LoadImageW just returns
// NULL, Windows keeps the old icon, and nothing surfaces the reason. This
// module reads the ICO header and reports exactly what is wrong, so the
// failure is diagnosable from the log instead of guessed at.

export interface IconEntry {
    width: number;
    height: number;
    bitCount: number;
    bytesInRes: number;
    imageOffset: number;
    /** bitCount 0 means the image data is an embedded PNG. */
    pngCompressed: boolean;
}

export interface IconInspection {
    /** A well-formed ICO whose entries all fit inside the file. */
    valid: boolean;
    /** Detected container format, e.g. 'ico', 'png', 'unknown'. */
    format: string;
    imageCount: number;
    entries: IconEntry[];
    /** Human-readable reason, present when valid is false. */
    problem?: string;
    /**
     * Offset of an ICO header found past byte 0. Non-zero means the file is a
     * container that happens to embed an icon, which LoadImageW cannot read.
     */
    embeddedIcoOffset?: number;
}

const ICONDIR_SIZE = 6;
const ICONDIRENT_SIZE = 16;
const TYPE_ICON = 1;
const TYPE_CURSOR = 2;

// Planes must be 0 or 1; anything else means the bytes are not an ICONDIRENT.
const VALID_PLANES = [0, 1];
const VALID_BIT_COUNTS = [0, 1, 4, 8, 16, 24, 32];

function detectContainerFormat(buf: Buffer): string {
    // ICONDIR is two u16 fields: reserved (must be 0) then type (1 = icon).
    if (buf.length >= 4 && buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === TYPE_ICON) return 'ico';
    if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
    if (buf.length >= 4 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'gif';
    if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) return 'bmp';
    if (buf.length >= 4 && buf.readUInt32LE(0) === 0x0000f000) return 'cur';
    return 'unknown';
}

function readEntries(buf: Buffer, base: number, count: number): IconEntry[] {
    const entries: IconEntry[] = [];
    for (let i = 0; i < count; i++) {
        const o = base + ICONDIRENT_SIZE * i;
        if (o + ICONDIRENT_SIZE > buf.length) break;
        const bitCount = buf.readUInt16LE(o + 6);
        entries.push({
            // A stored width/height of 0 means 256 in the ICO format.
            width: buf[o] === 0 ? 256 : buf[o],
            height: buf[o + 1] === 0 ? 256 : buf[o + 1],
            bitCount,
            bytesInRes: buf.readUInt32LE(o + 8),
            imageOffset: buf.readUInt32LE(o + 12),
            pngCompressed: bitCount === 0,
        });
    }
    return entries;
}

/**
 * Locate an ICO header that starts past byte 0.
 *
 * A file that embeds an icon rather than being one (container formats, wrapped
 * exports) is a recurring cause of "the icon silently does not appear", because
 * LoadImageW only ever reads a header at offset 0. The candidate is sanity
 * checked so random bytes do not produce a misleading hint.
 */
export function findEmbeddedIcoOffset(buf: Buffer): number | undefined {
    for (let i = 1; i + ICONDIR_SIZE <= Math.min(buf.length, 4096 + ICONDIR_SIZE); i++) {
        if (buf.readUInt16LE(i) !== 0 || buf.readUInt16LE(i + 2) !== TYPE_ICON) continue;
        const count = buf.readUInt16LE(i + 4);
        if (count === 0) continue;
        const directoryEnd = i + ICONDIR_SIZE + ICONDIRENT_SIZE * count;
        if (directoryEnd > buf.length) continue;
        return i;
    }
    return undefined;
}

export function inspectIconFile(buf: Buffer): IconInspection {
    const format = detectContainerFormat(buf);
    const embeddedIcoOffset = findEmbeddedIcoOffset(buf);
    const invalid = (problem: string, imageCount = 0, entries: IconEntry[] = []): IconInspection => ({
        valid: false, format, imageCount, entries, problem, embeddedIcoOffset,
    });

    if (buf.length < ICONDIR_SIZE) {
        return invalid(`file is only ${buf.length} bytes`);
    }
    if (format !== 'ico') {
        // A non-ICO file renamed to .ico is the single most common cause.
        return invalid(
            `not an ICO file (detected container: ${format}). ` +
            `Windows needs a real multi-size .ico; a renamed .png/.jpg will never load.`
        );
    }

    const reserved = buf.readUInt16LE(0);
    const type = buf.readUInt16LE(2);
    const count = buf.readUInt16LE(4);

    if (reserved !== 0) return invalid(`bad ICONDIR reserved field (${reserved}, expected 0)`, count);
    if (type !== TYPE_ICON && type !== TYPE_CURSOR) {
        return invalid(`bad ICONDIR type (${type}, expected 1 for icon)`, count);
    }
    if (count === 0) return invalid('ICONDIR declares 0 images');

    const entries = readEntries(buf, ICONDIR_SIZE, count);
    if (entries.length !== count) {
        return invalid(
            `ICONDIR claims ${count} images but the directory is truncated ` +
            `(need ${ICONDIR_SIZE + ICONDIRENT_SIZE * count} bytes, file has ${buf.length})`,
            count, entries
        );
    }

    for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const at = `image ${i} (${e.width}x${e.height})`;
        if (e.imageOffset + e.bytesInRes > buf.length) {
            return invalid(
                `${at} points past the end of the file ` +
                `(offset ${e.imageOffset} + ${e.bytesInRes} bytes > ${buf.length}). ` +
                `The file is truncated or is not a plain ICO.`,
                count, entries
            );
        }
        const planes = buf.readUInt16LE(ICONDIR_SIZE + ICONDIRENT_SIZE * i + 4);
        if (!VALID_PLANES.includes(planes)) {
            return invalid(`${at} has an invalid color plane count (${planes}); the bytes are not a valid ICONDIRENT`, count, entries);
        }
        if (!VALID_BIT_COUNTS.includes(e.bitCount)) {
            return invalid(`${at} has an invalid bit depth (${e.bitCount}); the bytes are not a valid ICONDIRENT`, count, entries);
        }
    }

    return { valid: true, format, imageCount: count, entries, problem: undefined, embeddedIcoOffset };
}

export function describeIconSizes(entries: IconEntry[]): string {
    return entries.map((e) => `${e.width}x${e.height}`).join(', ');
}
