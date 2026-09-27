import { describe, it, expect } from 'vitest';
import { resolvePmd3Timeout, PMD3_TIMEOUT_MS } from '../src/main/ios-utils';

// The onefile bundle was measured at 14.5-15.9s per invocation through the
// exact execFile path runPmd3 uses, on repeated runs. Any budget at or below
// that will kill live calls and look exactly like "iOS detection is broken".
const MEASURED_STANDALONE_MS = 16000;

describe('resolvePmd3Timeout', () => {
    it('uses the per-backend default when no override is given', () => {
        expect(resolvePmd3Timeout('standalone')).toBe(PMD3_TIMEOUT_MS.standalone);
        expect(resolvePmd3Timeout('venv')).toBe(PMD3_TIMEOUT_MS.venv);
    });

    it('never returns undefined, which Node would fire as an immediate timeout', () => {
        // Regression guard: runPmd3 once scheduled its timer with the raw
        // optional parameter instead of the resolved value. Once the default
        // was removed that parameter became undefined and every call failed in
        // ~30ms while reporting a 45s timeout.
        expect(resolvePmd3Timeout('standalone', undefined)).toBeTypeOf('number');
        expect(resolvePmd3Timeout('venv', undefined)).toBeTypeOf('number');
        expect(resolvePmd3Timeout('standalone')).toBeGreaterThan(0);
    });

    it('honours an explicit override', () => {
        expect(resolvePmd3Timeout('standalone', 5000)).toBe(5000);
        expect(resolvePmd3Timeout('venv', 1234)).toBe(1234);
    });

    it('gives the standalone bundle enough headroom over its measured cost', () => {
        expect(PMD3_TIMEOUT_MS.standalone).toBeGreaterThan(MEASURED_STANDALONE_MS);
    });

    it('keeps the venv budget positive', () => {
        expect(PMD3_TIMEOUT_MS.venv).toBeGreaterThan(0);
    });
});
