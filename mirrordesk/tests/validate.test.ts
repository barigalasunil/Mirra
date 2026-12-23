import { describe, it, expect } from 'vitest';
import { isValidAdbDeviceId, isValidIosUdid, isValidIpPort, assertSafeAdbArgs } from '../src/main/validate';

describe('isValidAdbDeviceId', () => {
    it('accepts real adb ids', () => {
        for (const id of ['ZD2224KLHV', 'emulator-5554', '192.168.0.7:5555', 'R58M12ABCDE']) {
            expect(isValidAdbDeviceId(id)).toBe(true);
        }
    });
    it('rejects option-like, empty, spaced and non-string values', () => {
        for (const id of ['-s', '--help', '', 'a b', 'a;b', '../x', 'x'.repeat(65), null, undefined, 5]) {
            expect(isValidAdbDeviceId(id)).toBe(false);
        }
    });
});

describe('isValidIosUdid', () => {
    it('accepts 40-hex and 8-16 style UDIDs', () => {
        expect(isValidIosUdid('0123456789abcdef0123456789abcdef01234567')).toBe(true);
        expect(isValidIosUdid('00008110-001234567890401E')).toBe(true);
    });
    it('rejects option-like and junk values', () => {
        for (const u of ['--help', '-x1234567', 'zzzzzzzz', '', 'abc', null]) {
            expect(isValidIosUdid(u)).toBe(false);
        }
    });
});

describe('isValidIpPort', () => {
    it('accepts ip:port', () => {
        expect(isValidIpPort('192.168.0.7:5555')).toBe(true);
    });
    it('rejects bad octets, ports and formats', () => {
        for (const v of ['192.168.0.256:5555', '192.168.0.7', '192.168.0.7:0', '192.168.0.7:70000', '-a:5555', 'host:5555', '']) {
            expect(isValidIpPort(v)).toBe(false);
        }
    });
});

describe('assertSafeAdbArgs', () => {
    it('passes normal commands', () => {
        expect(() => assertSafeAdbArgs(['devices', '-l'])).not.toThrow();
        expect(() => assertSafeAdbArgs(['-s', 'ZD2224KLHV', 'shell', 'getprop', 'x'])).not.toThrow();
        expect(() => assertSafeAdbArgs(['connect', '192.168.0.7:5555'])).not.toThrow();
    });
    it('blocks a bad target', () => {
        expect(() => assertSafeAdbArgs(['-s', '--version', 'shell'])).toThrow();
        expect(() => assertSafeAdbArgs(['connect', '-h'])).toThrow();
    });
});
