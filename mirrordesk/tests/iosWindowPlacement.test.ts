import { describe, it, expect } from 'vitest';
import { computeMirrorPlacement, type MirrorPlacementInput } from '../src/main/iosWindowPlacement';

const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };
const TOOLBAR = { x: 0, y: 100, width: 64, height: 500 };
const IPHONE_PRO = { width: 420, height: 910 };

function place(overrides: Partial<MirrorPlacementInput> = {}) {
    return computeMirrorPlacement({
        workArea: WORK_AREA,
        toolbarBounds: TOOLBAR,
        size: IPHONE_PRO,
        ...overrides,
    });
}

function move(overrides: Partial<MirrorPlacementInput> = {}) {
    return computeMirrorPlacement({
        workArea: WORK_AREA,
        toolbarBounds: TOOLBAR,
        size: null,
        currentSize: IPHONE_PRO,
        ...overrides,
    });
}

describe('computeMirrorPlacement — sizing path', () => {
    it('places the mirror to the right of the toolbar', () => {
        const p = place();

        expect(p.x).toBe(TOOLBAR.x + TOOLBAR.width + 8);
        expect(p.y).toBe(TOOLBAR.y);
        expect(p.width).toBe(420);
        expect(p.height).toBe(910);
        expect(p.moveOnly).toBe(false);
        expect(p.scaled).toBe(false);
        expect(p.flipped).toBe(false);
        expect(p.clamped).toBe(false);
    });

    it('aligns the mirror top with the toolbar top but never above the work area', () => {
        const atTop = place({ toolbarBounds: { x: 0, y: 0, width: 64, height: 500 } });
        expect(atTop.y).toBe(WORK_AREA.y + 24);

        // Toolbar high enough that top-aligning still fits the whole window.
        const fits = place({ toolbarBounds: { x: 0, y: 60, width: 64, height: 500 } });
        expect(fits.y).toBe(60);

        // Toolbar so low that top-aligning would push the bottom off-screen:
        // clamp upward so the window stays fully visible.
        const tooLow = place({ toolbarBounds: { x: 0, y: 300, width: 64, height: 500 } });
        expect(tooLow.y).toBe(1040 - 24 - 910);
        expect(tooLow.y + tooLow.height).toBeLessThanOrEqual(1040 - 24);
    });

    it('keeps the whole window inside the work area', () => {
        const p = place({ toolbarBounds: { x: 0, y: 0, width: 64, height: 200 } });

        expect(p.y).toBeGreaterThanOrEqual(WORK_AREA.y);
        expect(p.y + p.height).toBeLessThanOrEqual(WORK_AREA.y + WORK_AREA.height);
    });

    it('falls back to the work area left inset when toolbar bounds are unknown', () => {
        const p = place({ toolbarBounds: null });

        expect(p.x).toBe(24);
        expect(p.y).toBe(24);
    });

    it('scales the window down to fit a short work area, preserving aspect', () => {
        const p = place({ workArea: { x: 0, y: 0, width: 1920, height: 700 } });

        expect(p.scaled).toBe(true);
        expect(p.y + p.height).toBeLessThanOrEqual(700 - 24);
        expect(p.width / p.height).toBeCloseTo(IPHONE_PRO.width / IPHONE_PRO.height, 1);
    });

    it('scales down for a narrow work area', () => {
        const p = place({ workArea: { x: 0, y: 0, width: 400, height: 1040 } });

        expect(p.scaled).toBe(true);
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x + p.width).toBeLessThanOrEqual(400);
    });

    it('honors a work area that does not start at the origin', () => {
        const p = place({
            workArea: { x: 1920, y: 0, width: 1920, height: 1040 },
            toolbarBounds: { x: 1920, y: 100, width: 64, height: 500 },
        });

        expect(p.x).toBe(1920 + 64 + 8);
        expect(p.y).toBe(100);
    });

    it('survives a degenerate zero-size work area without NaN or negatives', () => {
        const p = place({ workArea: { x: 0, y: 0, width: 0, height: 0 } });

        expect(Number.isFinite(p.x)).toBe(true);
        expect(Number.isFinite(p.y)).toBe(true);
        expect(p.width).toBeGreaterThan(0);
        expect(p.height).toBeGreaterThan(0);
    });

    it('honors custom gap and padding', () => {
        const p = place({ gap: 30, padding: 60 });

        expect(p.x).toBe(TOOLBAR.x + TOOLBAR.width + 30);
        // A 910px window cannot start at toolbar.y=100 with a 60px bottom
        // inset, so the top is clamped to keep the window fully on-screen.
        expect(p.y).toBe(980 - 910);
        expect(p.y).toBeGreaterThanOrEqual(60);
    });
});

describe('computeMirrorPlacement — side flipping', () => {
    it('stays right of the toolbar when the right side has room', () => {
        const p = place({ toolbarBounds: { x: 1000, y: 100, width: 64, height: 500 } });

        // 1000+64+8+420 = 1492 < 1896, so no flip is warranted even though
        // the toolbar sits past the horizontal midpoint.
        expect(p.flipped).toBe(false);
        expect(p.x).toBe(1072);
    });

    it('flips to the left of the toolbar when the right side would overflow', () => {
        const p = place({ toolbarBounds: { x: 1700, y: 100, width: 64, height: 500 } });

        expect(p.flipped).toBe(true);
        expect(p.side).toBe('left');
        // 1700 - 8 - 420
        expect(p.x).toBe(1272);
        expect(p.x + p.width).toBeLessThanOrEqual(WORK_AREA.x + WORK_AREA.width - 24);
        expect(p.clamped).toBe(false);
    });

    it('flips when the toolbar is hard against the right edge', () => {
        const p = place({ toolbarBounds: { x: 1856, y: 100, width: 64, height: 500 } });

        expect(p.flipped).toBe(true);
        expect(p.x).toBe(1856 - 8 - 420);
    });

    it('picks the roomier side when neither side fully fits, then clamps', () => {
        // 400px work area: the 420px request does not fit, so it is scaled
        // down and then clamped into the work area.
        const narrow = { x: 0, y: 0, width: 400, height: 1040 };
        const p = place({ workArea: narrow, toolbarBounds: { x: 0, y: 100, width: 64, height: 500 } });

        expect(p.scaled).toBe(true);
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x + p.width).toBeLessThanOrEqual(narrow.width);
    });

    it('does not flip back and forth near the boundary', () => {
        // 420px mirror, 8px gap, 24px right inset. The right placement starts
        // at toolbarRight+8 and must end by 1896, so the toolbar's left edge
        // can sit at most at x=1404 before the right side stops fitting.
        const atLimit = place({ toolbarBounds: { x: 1404, y: 100, width: 64, height: 500 } });
        expect(atLimit.flipped).toBe(false);
        expect(atLimit.x).toBe(1404 + 64 + 8);

        const pastLimit = place({ toolbarBounds: { x: 1405, y: 100, width: 64, height: 500 } });
        expect(pastLimit.flipped).toBe(true);
    });
});

describe('computeMirrorPlacement — move-only (SWP_NOSIZE) path', () => {
    it('reports moveOnly and preserves the current size', () => {
        const p = move();

        expect(p.moveOnly).toBe(true);
        expect(p.width).toBe(420);
        expect(p.height).toBe(910);
        expect(p.scaled).toBe(false);
    });

    it('never scales in move-only mode, even on a short work area', () => {
        const p = move({ workArea: { x: 0, y: 0, width: 1920, height: 700 } });

        expect(p.moveOnly).toBe(true);
        expect(p.scaled).toBe(false);
        expect(p.height).toBe(910);
    });

    it('uses the sink-chosen size for the flip decision', () => {
        // Toolbar at x=1500: a 200px-wide window fits to its right
        // (1572+200=1772 <= 1896) but a 420px one would not (1572+420=1992).
        const narrowSink = move({
            toolbarBounds: { x: 1500, y: 100, width: 64, height: 500 },
            currentSize: { width: 200, height: 430 },
        });
        expect(narrowSink.flipped).toBe(false);
        expect(narrowSink.x).toBe(1500 + 64 + 8);

        // Same toolbar, wider sink window: now the right side overflows.
        const wideSink = move({
            toolbarBounds: { x: 1500, y: 100, width: 64, height: 500 },
            currentSize: { width: 420, height: 910 },
        });
        expect(wideSink.flipped).toBe(true);
    });

    it('flips for a narrow sink window hard against the right edge', () => {
        const p = move({
            toolbarBounds: { x: 1856, y: 100, width: 64, height: 500 },
            currentSize: { width: 200, height: 430 },
        });

        expect(p.flipped).toBe(true);
        expect(p.x).toBe(1856 - 8 - 200);
    });

    it('flips for a wide window that would overflow on the right', () => {
        const p = move({
            toolbarBounds: { x: 1700, y: 100, width: 64, height: 500 },
            currentSize: { width: 420, height: 910 },
        });

        expect(p.flipped).toBe(true);
    });

    it('falls back to a 1x1 size when no current size is known', () => {
        const p = move({ currentSize: null });

        expect(p.moveOnly).toBe(true);
        expect(p.width).toBeGreaterThan(0);
        expect(p.height).toBeGreaterThan(0);
        expect(Number.isFinite(p.x)).toBe(true);
    });
});
