import net from 'net';

/**
 * Cheap "is an iPhone plugged in?" check.
 *
 * Apple Mobile Device Service (installed with iTunes / Apple Devices) listens
 * on 127.0.0.1:27015 and speaks the usbmux protocol. Asking it for the device
 * list is one tiny TCP round-trip. The alternative, `pymobiledevice3 usbmux
 * list`, is a PyInstaller --onefile bundle that re-extracts itself on every run
 * (~15s of CPU and disk, plus an antivirus scan), which is far too heavy to run
 * every few seconds.
 *
 * The probe only tells us WHICH devices are attached (serial numbers). Names
 * and versions still come from pymobiledevice3, but only when that set changes.
 */
export const USBMUX_HOST = '127.0.0.1';
export const USBMUX_PORT = 27015;

const PLIST_HEAD =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">' +
    '<plist version="1.0">';

export function buildListDevicesPacket(tag = 1): Buffer {
    const payload = Buffer.from(
        PLIST_HEAD +
        '<dict><key>MessageType</key><string>ListDevices</string>' +
        '<key>ClientVersionString</key><string>mirra</string>' +
        '<key>ProgName</key><string>mirra</string></dict></plist>',
        'utf8'
    );
    const header = Buffer.alloc(16);
    header.writeUInt32LE(16 + payload.length, 0); // total length
    header.writeUInt32LE(1, 4);                   // version: plist protocol
    header.writeUInt32LE(8, 8);                   // request: plist message
    header.writeUInt32LE(tag, 12);
    return Buffer.concat([header, payload]);
}

/** Serial numbers found in a ListDevices reply body (sorted, de-duplicated). */
export function parseSerials(body: string): string[] {
    const out = new Set<string>();
    const re = /<key>SerialNumber<\/key>\s*<string>([^<]*)<\/string>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) !== null) out.add(m[1]);
    return [...out].sort();
}

/**
 * Resolves with the attached devices' serial numbers, or `null` when the
 * service cannot be reached (not installed or not running), so callers can
 * fall back to the slow path.
 */
export function probeUsbmux(timeoutMs = 1500, host = USBMUX_HOST, port = USBMUX_PORT): Promise<string[] | null> {
    return new Promise((resolve) => {
        let settled = false;
        const chunks: Buffer[] = [];
        let received = 0;
        let expected = 0;

        const done = (value: string[] | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            socket.destroy();
            resolve(value);
        };

        const socket = net.connect({ host, port });
        const timer = setTimeout(() => done(null), timeoutMs);

        socket.on('connect', () => socket.write(buildListDevicesPacket()));
        socket.on('error', () => done(null));
        socket.on('close', () => done(null));
        socket.on('data', (d) => {
            chunks.push(d);
            received += d.length;
            if (!expected && received >= 4) expected = Buffer.concat(chunks).readUInt32LE(0);
            if (expected && received >= expected) {
                const all = Buffer.concat(chunks);
                done(parseSerials(all.subarray(16, expected).toString('utf8')));
            }
        });
    });
}
