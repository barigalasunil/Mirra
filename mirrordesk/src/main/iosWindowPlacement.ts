// Pure geometry for placing the Android (scrcpy) and iOS (UxPlay) mirror
// windows next to the Mirra toolbar.
//
// This module is deliberately free of electron and Win32 imports so the
// placement math can be unit tested. scrcpyWindow.ts owns the native side
// (GetWindowRect / SetWindowPos) and feeds measurements in here.

export interface PlacementRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export type PlacementSide = 'right' | 'left';

export interface MirrorPlacementInput {
    /** Usable display area (excludes the taskbar), in DIPs. */
    workArea: PlacementRect;
    /** Mirra toolbar bounds in DIPs, or null when they are not known yet. */
    toolbarBounds: PlacementRect | null;
    /**
     * Size to apply, in DIPs. When null the caller wants a move-only
     * placement and `currentSize` describes what the window already is.
     */
    size?: { width: number; height: number } | null;
    /** Window's existing on-screen size in DIPs, for move-only placement. */
    currentSize?: { width: number; height: number } | null;
    /** Gap between the toolbar and the mirror window. */
    gap?: number;
    /** Minimum inset from the work area edges; keeps the title bar visible. */
    padding?: number;
}

export interface MirrorPlacement {
    x: number;
    y: number;
    /** Size to send to SetWindowPos. Equal to the input size/currentSize. */
    width: number;
    height: number;
    /** Caller should pass SWP_NOSIZE and cx=0/cy=0 to SetWindowPos. */
    moveOnly: boolean;
    /** The size had to be scaled down to fit the work area. */
    scaled: boolean;
    /** The mirror was placed left of the toolbar instead of right of it. */
    flipped: boolean;
    /** The computed position was outside the work area and got clamped. */
    clamped: boolean;
    side: PlacementSide;
}

const DEFAULT_GAP = 8;
const DEFAULT_PADDING = 24;

function clamp(value: number, min: number, max: number): number {
    if (max < min) return min;
    return Math.min(Math.max(value, min), max);
}

function roundTo(value: number): number {
    return Math.round(value);
}

export function computeMirrorPlacement(input: MirrorPlacementInput): MirrorPlacement {
    const gap = input.gap ?? DEFAULT_GAP;
    const padding = input.padding ?? DEFAULT_PADDING;
    const { workArea, toolbarBounds } = input;

    // A work area smaller than the padding is degenerate; drop the padding
    // rather than produce a negative available span.
    const inset = Math.min(padding, Math.floor(workArea.width / 4), Math.floor(workArea.height / 4));
    const left = workArea.x + inset;
    const top = workArea.y + inset;
    const right = workArea.x + workArea.width - inset;
    const bottom = workArea.y + workArea.height - inset;
    const availWidth = Math.max(1, right - left);
    const availHeight = Math.max(1, bottom - top);

    // ── Size ────────────────────────────────────────────────────────────────
    // A requested size is fitted to the work area (preserving the phone's
    // aspect ratio) because the mirror is a tall portrait window and height
    // is usually the binding constraint on short screens. A move-only
    // placement never touches the size, so whatever the sink chose stands.
    const requested = input.size ?? null;
    let scaled = false;
    let width: number;
    let height: number;

    if (requested && requested.width > 0 && requested.height > 0) {
        const fit = Math.min(1, availWidth / requested.width, availHeight / requested.height);
        scaled = fit < 1;
        width = Math.max(1, Math.round(requested.width * fit));
        height = Math.max(1, Math.round(requested.height * fit));
    } else {
        const current = input.currentSize;
        width = current && current.width > 0 ? Math.round(current.width) : 1;
        height = current && current.height > 0 ? Math.round(current.height) : 1;
    }

    // ── Horizontal: pick the side with more room, preferring right ─────────
    // Preference order:
    //   1. right of the toolbar, if it fits inside the work area
    //   2. left of the toolbar, if that fits
    //   3. whichever side has more room, then clamp into the work area
    // Preferring right keeps the common case (toolbar docked left) stable and
    // makes the mirror only flip when flipping actually avoids going
    // off-screen.
    const toolbarRight = toolbarBounds ? toolbarBounds.x + toolbarBounds.width : left;
    const rightX = toolbarBounds ? toolbarRight + gap : left;
    const leftX = toolbarBounds ? toolbarBounds.x - gap - width : left;

    const rightRoom = right - rightX;
    const leftRoom = leftX - left;

    let side: PlacementSide;
    let wantedX: number;
    if (rightRoom >= width) {
        side = 'right';
        wantedX = rightX;
    } else if (leftRoom >= width) {
        side = 'left';
        wantedX = leftX;
    } else if (leftRoom > rightRoom) {
        side = 'left';
        wantedX = leftX;
    } else {
        side = 'right';
        wantedX = rightX;
    }

    // ── Vertical: align to the toolbar top, never above the work area ──────
    // The toolbar is far shorter than the mirror, so vertically centering on
    // it would push the title bar off the top of the screen. Aligning the top
    // edges keeps the two windows visually aligned and keeps the title bar
    // reachable.
    const wantedY = Math.max(toolbarBounds ? toolbarBounds.y : top, top);

    const x = clamp(roundTo(wantedX), left, right - width);
    const y = clamp(roundTo(wantedY), top, bottom - height);

    return {
        x,
        y,
        width,
        height,
        moveOnly: requested === null,
        scaled,
        flipped: side === 'left',
        clamped: x !== roundTo(wantedX) || y !== roundTo(wantedY),
        side,
    };
}

// Back-compat wrapper for the iOS first-placement path, which always applies
// an explicit size.
export function computeIosWindowPlacement(
    input: Omit<MirrorPlacementInput, 'size' | 'moveOnly'> & { size: { width: number; height: number } }
): MirrorPlacement {
    return computeMirrorPlacement(input);
}
