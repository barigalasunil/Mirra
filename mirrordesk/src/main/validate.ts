/**
 * Input checks for values that come from the renderer and end up as arguments
 * to adb, scrcpy or pymobiledevice3.
 *
 * Those programs are always started with an argument array (never through a
 * shell), so this is not about shell injection. It stops a value that starts
 * with "-" from being read as an option, and rejects anything that is not a
 * plausible device identifier.
 */

// adb serials ("ZD2224KLHV", "emulator-5554") and wireless ids ("192.168.0.7:5555").
const ADB_DEVICE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

// iOS UDIDs: 40 hex digits, or 8 hex + '-' + 16 hex on newer devices.
const IOS_UDID = /^[A-Fa-f0-9][A-Fa-f0-9-]{7,63}$/;

export function isValidAdbDeviceId(id: unknown): id is string {
    return typeof id === 'string' && ADB_DEVICE_ID.test(id);
}

export function isValidIosUdid(udid: unknown): udid is string {
    return typeof udid === 'string' && IOS_UDID.test(udid);
}

export function isValidIpPort(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{1,5})$/.exec(value);
    if (!m) return false;
    const octets = m.slice(1, 5).map(Number);
    const port = Number(m[5]);
    return octets.every(o => o <= 255) && port >= 1 && port <= 65535;
}

/**
 * Throws if an adb argument list targets a device or address that fails the
 * checks above. Only the two places where renderer data is used as a target
 * are inspected: `-s <id>` and `connect <ip:port>`.
 */
export function assertSafeAdbArgs(args: string[]): void {
    if (args[0] === '-s' && !isValidAdbDeviceId(args[1])) {
        throw new Error('Invalid device id');
    }
    if (args[0] === 'connect' && !isValidIpPort(args[1])) {
        throw new Error('Invalid address. Use the form 192.168.0.7:5555');
    }
}
