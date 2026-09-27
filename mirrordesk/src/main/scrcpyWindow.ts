import koffi from 'koffi';
import { computeMirrorPlacement, type PlacementRect } from './iosWindowPlacement';
import { getAppIconStatus } from './appIcon';
import type { IconFlavor } from './appIdentity';

/** The native mirror windows are the two non-main flavours. */
export type MirrorFlavor = Extract<IconFlavor, 'android' | 'ios'>;

const user32 = koffi.load('user32.dll');

koffi.struct('LPRECT', {
    left: 'long',
    top: 'long',
    right: 'long',
    bottom: 'long',
});

const FindWindowW = user32.func('uintptr __stdcall FindWindowW(const char *lpClassName, const char16_t *lpWindowName)');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(void* hWnd, LPRECT* lpRect)');
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(void* hWnd, void* hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags)');
const ShowWindow = user32.func('bool __stdcall ShowWindow(void* hWnd, int nCmdShow)');
const PostMessageW = user32.func('bool __stdcall PostMessageW(void* hWnd, uint Msg, void* wParam, void* lParam)');
const WNDENUMPROC = koffi.proto('bool __stdcall WNDENUMPROC(void* hwnd, void* lparam)');
const EnumWindows = user32.func('bool __stdcall EnumWindows(WNDENUMPROC *lpEnumFunc, void *lParam)');
const GetWindowThreadProcessId = user32.func('uint __stdcall GetWindowThreadProcessId(void* hWnd, uint* lpdwProcessId)');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(void* hWnd)');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(void* hWnd)');
const SetWindowTextW = user32.func('bool __stdcall SetWindowTextW(void* hWnd, const char16_t *lpString)');
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(void* hWnd, char16_t *lpString, int nMaxCount)');
// Icon injection for the native mirror windows. Note the x64-correct types:
// WPARAM/LPARAM are pointer-sized, so they must be uintptr_t/intptr_t, and
// SendMessageW returns a 64-bit LRESULT.
const LoadImageW = user32.func('void* __stdcall LoadImageW(void* hinst, const char16_t *lpszName, uint uType, int cxDesired, int cyDesired, uint fuLoad)');
const SendMessageW = user32.func('int64_t __stdcall SendMessageW(void* hWnd, uint Msg, uintptr_t wParam, intptr_t lParam)');

const IMAGE_ICON = 1;
const LR_LOADFROMFILE = 0x00000010;
const WM_SETICON = 0x0080;
const ICON_SMALL = 0x0;
const ICON_BIG = 0x1;

const MIRROR_TITLE = 'Mirra Mirror';
const WM_CLOSE = 0x0010;
const SW_MINIMIZE = 6;
const SW_RESTORE = 9;
const HWND_TOPMOST = -1;
const HWND_NOTOPMOST = -2;
const HWND_TOP = 0;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
const SWP_SHOWWINDOW = 0x0040;
const NULL_HWND = 0;

export interface MirrorRect {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

let mirrorHwnd: number | null = null;
let currentRect: MirrorRect | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

// iOS mirror tracking (UxPlay/GStreamer video window)
const IOS_MIRROR_TITLE = 'Mirra Cast';
let iosMirrorHwnd: number | null = null;
let iosCurrentRect: MirrorRect | null = null;
let iosPollTimer: ReturnType<typeof setInterval> | null = null;
let iosUxplayPid: number | null = null;

function findMirrorWindow(): number | null {
    try {
        const h = FindWindowW(null, MIRROR_TITLE);
        return h === 0 ? null : Number(h);
    } catch {
        return null;
    }
}

function refresh() {
    if (mirrorHwnd === null) {
        mirrorHwnd = findMirrorWindow();
        if (mirrorHwnd === null) return;
    }
    try {
        const buf = Buffer.alloc(16);
        if (GetWindowRect(mirrorHwnd, buf)) {
            currentRect = {
                left: buf.readInt32LE(0),
                top: buf.readInt32LE(4),
                right: buf.readInt32LE(8),
                bottom: buf.readInt32LE(12),
            };
        } else {
            mirrorHwnd = null;
        }
    } catch {
        mirrorHwnd = null;
    }
}

export function startTracking(onUpdate?: () => void): void {
    stopTracking();
    refresh();
    positionAndroidMirrorIfNeeded();
    onUpdate?.();
    pollTimer = setInterval(() => {
        refresh();
        // startTracking() runs right after spawn, long before scrcpy opens its
        // window, so the first placement is retried on each tick until the
        // window is actually found. The androidPositioned guard makes this a
        // no-op after the first success.
        positionAndroidMirrorIfNeeded();
        onUpdate?.();
    }, 300);
}

export function stopTracking(): void {
    if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
    mirrorHwnd = null;
    currentRect = null;
    androidPositioned = false;
}

export function getMirrorRect(): MirrorRect | null {
    return currentRect;
}

export function refreshMirrorRect(): void {
    refresh();
}

export function minimizeMirror(): void {
    if (mirrorHwnd !== null) ShowWindow(mirrorHwnd, SW_MINIMIZE);
}

export function restoreMirror(): void {
    if (mirrorHwnd !== null) ShowWindow(mirrorHwnd, SW_RESTORE);
}

export function setMirrorTopmost(on: boolean): void {
    if (mirrorHwnd !== null) {
        SetWindowPos(mirrorHwnd, on ? HWND_TOPMOST : HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
    }
}

export function closeMirrorGracefully(): void {
    if (mirrorHwnd !== null) PostMessageW(mirrorHwnd, WM_CLOSE, 0, 0);
}

// Bring all visible top-level windows belonging to the given process to the
// front (restore if minimized). Returns the number of windows raised.
export function raiseProcessWindows(pid: number): number {
    if (!pid) return 0;
    let raised = 0;
    let enumerated = 0;
    const cb = koffi.register((hwnd: unknown): boolean => {
        try {
            enumerated++;
            const pidBuf = Buffer.alloc(4);
            GetWindowThreadProcessId(hwnd, pidBuf);
            if (pidBuf.readUInt32LE(0) !== pid) return true;
            if (!IsWindowVisible(hwnd)) return true;
            ShowWindow(hwnd, SW_RESTORE);
            SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
            SetForegroundWindow(hwnd);
            raised++;
        } catch (e) {
            console.error('[raiseProcessWindows] callback error:', e);
        }
        return true;
    }, koffi.pointer(WNDENUMPROC));
    try {
        const result = EnumWindows(cb, null);
        console.log('[raiseProcessWindows] EnumWindows returned', result, '- enumerated', enumerated, 'windows, raised', raised, 'for pid', pid);
    } catch (e) {
        console.error('[raiseProcessWindows] EnumWindows exception:', e);
    } finally {
        koffi.unregister(cb);
    }
    return raised;
}

// ── iOS mirror rect tracking ────────────────────────────────────────────────
// UxPlay creates a GStreamer video window. Finding it reliably is hard because:
//   - -n "Mirra Cast" sets the AirPlay service name, NOT the window title
//   - GStreamer's glimagesink creates a window with its own title (e.g. "SDL_app", "OpenGL")
//   - PID matching may fail if GStreamer runs in a different process
//   - Size matching is fragile (stream resolution varies)
//
// Strategy: snapshot all visible windows BEFORE UxPlay spawns, then on each
// poll find the NEW window that appeared. This is the most reliable approach
// because it doesn't depend on title, PID, or size.

let iosChildPids: Set<number> = new Set();
let lastTitleSetAt = 0;
const TITLE_REAPPLY_MS = 3000;

// Build the full set of PIDs to match: the uxplay process itself plus any
// child processes (e.g. GStreamer pipeline workers).
function getIosPids(): number[] {
    const pids: number[] = [];
    if (iosUxplayPid) pids.push(iosUxplayPid);
    for (const cp of iosChildPids) pids.push(cp);
    return pids;
}

export function setIosMirrorPid(pid: number): void {
    iosUxplayPid = pid;

    // Debug: dump all visible windows for diagnostics
    let cb: any = null;
    try {
        cb = koffi.register((hwnd: unknown): boolean => {
            try {
                const pidBuf = Buffer.alloc(4);
                GetWindowThreadProcessId(hwnd, pidBuf);
                const buf = Buffer.alloc(16);
                const hasRect = GetWindowRect(hwnd, buf);
                const w = hasRect ? buf.readInt32LE(8) - buf.readInt32LE(0) : 0;
                const h = hasRect ? buf.readInt32LE(12) - buf.readInt32LE(4) : 0;
                const titleBuf = Buffer.alloc(256 * 2);
                const titleLen = GetWindowTextW(hwnd, titleBuf, 256);
                const title = titleLen > 0 ? titleBuf.subarray(0, titleLen * 2).toString('utf16le') : '(no title)';
                console.log(`[ios-mirror] visible window: hwnd=${Number(hwnd)} pid=${pidBuf.readUInt32LE(0)} size=${w}x${h} title="${title}"`);
            } catch { /* skip */ }
            return true;
        }, koffi.pointer(WNDENUMPROC));
        EnumWindows(cb, null);
    } catch { /* best effort */ } finally {
        if (cb) koffi.unregister(cb);
    }

    // Collect child PIDs (best effort) — GStreamer may run in a child process
    try {
        iosChildPids.clear();
        const { execSync } = require('child_process') as typeof import('child_process');
        // PowerShell Get-CimInstance (wmic is deprecated/removed in newer Windows)
        const out = execSync(
            `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | Select-Object -ExpandProperty ProcessId"`,
            { encoding: 'utf-8', timeout: 3000, windowsHide: true }
        );
        for (const line of out.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (/^\d+$/.test(trimmed)) iosChildPids.add(Number(trimmed));
        }
    } catch { /* best effort — child PIDs are optional, PID match on uxplay itself is primary */ }
    console.log('[ios-mirror] setIosMirrorPid:', pid, 'children:', [...iosChildPids]);
}

// Find the UxPlay/GStreamer video window by matching the owning process ID.
// This is the ONLY reliable method — window titles vary by sink, and
// size/snapshot heuristics can match unrelated windows.
//
// CRITICAL SAFETY: if no match is found, returns null. The caller MUST
// do nothing to any other window — silence is the correct behavior.
let cachedIosHwnd: number | null = null;

function findIosMirrorWindow(): number | null {
    // Fast path: if we already found the window, verify it's still alive
    if (cachedIosHwnd !== null) {
        try {
            const buf = Buffer.alloc(16);
            if (GetWindowRect(cachedIosHwnd, buf) && IsWindowVisible(cachedIosHwnd)) {
                return cachedIosHwnd;
            }
        } catch { /* dead */ }
        cachedIosHwnd = null;
    }

    const targetPids = getIosPids();
    if (targetPids.length === 0) {
        console.log('[ios-mirror] no target PIDs set — cannot find window');
        return null;
    }

    // Enumerate all top-level windows, match ONLY by PID
    let cb: any = null;
    try {
        cb = koffi.register((hwnd: unknown): boolean => {
            try {
                if (!IsWindowVisible(hwnd)) return true;

                const pidBuf = Buffer.alloc(4);
                GetWindowThreadProcessId(hwnd, pidBuf);
                const winPid = pidBuf.readUInt32LE(0);
                if (!targetPids.includes(winPid)) return true;

                const buf = Buffer.alloc(16);
                if (!GetWindowRect(hwnd, buf)) return true;
                const w = buf.readInt32LE(8) - buf.readInt32LE(0);
                const h = buf.readInt32LE(12) - buf.readInt32LE(4);

                // Skip tiny helper windows (e.g. IPC pipes) — only accept
                // windows large enough to be the actual video sink.
                if (w < 100 || h < 100) return true;

                // Read title for debug logging only
                const titleBuf = Buffer.alloc(256 * 2);
                const titleLen = GetWindowTextW(hwnd, titleBuf, 256);
                const title = titleLen > 0 ? titleBuf.subarray(0, titleLen * 2).toString('utf16le') : '(no title)';

                cachedIosHwnd = Number(hwnd);
                console.log('[ios-mirror] found window hwnd=', cachedIosHwnd,
                    'pid=', winPid, `size=${w}x${h}`, `title="${title}"`);
                return false; // stop enumeration
            } catch { /* skip bad hwnd */ }
            return true;
        }, koffi.pointer(WNDENUMPROC));
        EnumWindows(cb, null);
    } catch { /* best effort */ } finally {
        if (cb) koffi.unregister(cb);
    }

    if (cachedIosHwnd === null) {
        console.log('[ios-mirror] no window found for pid', iosUxplayPid,
                    'children:', [...iosChildPids]);
    }
    return cachedIosHwnd;
}

// Raise the iOS mirror window. Uses PID-based matching only — no title or
// size fallback. Also renames the window to "Mirra Cast".
export function raiseIosMirrorWindow(): boolean {
    const h = findIosMirrorWindow();
    if (h === null) return false;
    try {
        // Rename the GStreamer window so future title-based lookups work
        SetWindowTextW(h, IOS_MIRROR_TITLE);
        applyMirrorIcon(h, 'ios');
        ShowWindow(h, SW_RESTORE);
        SetWindowPos(h, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
        SetForegroundWindow(h);
        return true;
    } catch {
        return false;
    }
}

function refreshIos() {
    if (iosMirrorHwnd === null) {
        iosMirrorHwnd = findIosMirrorWindow();
        if (iosMirrorHwnd === null) return;
    }
    try {
        const buf = Buffer.alloc(16);
        if (GetWindowRect(iosMirrorHwnd, buf)) {
            iosCurrentRect = {
                left: buf.readInt32LE(0),
                top: buf.readInt32LE(4),
                right: buf.readInt32LE(8),
                bottom: buf.readInt32LE(12),
            };
            // Periodically re-apply title in case GStreamer reset it
            const now = Date.now();
            if (now - lastTitleSetAt > TITLE_REAPPLY_MS) {
                lastTitleSetAt = now;
                try { SetWindowTextW(iosMirrorHwnd, IOS_MIRROR_TITLE); } catch { /* */ }
            }
        } else {
            iosMirrorHwnd = null;
        }
    } catch {
        iosMirrorHwnd = null;
    }
}

export function startIosTracking(onUpdate?: () => void): void {
    // Stop any existing poll timer WITHOUT clearing iosUxplayPid —
    // the PID is set externally by setIosMirrorPid() and must survive.
    if (iosPollTimer) {
        clearInterval(iosPollTimer);
        iosPollTimer = null;
    }
    iosMirrorHwnd = null;
    iosCurrentRect = null;
    lastTitleSetAt = 0;
    iosSizeApplied = false;
    refreshIos();
    onUpdate?.();
    iosPollTimer = setInterval(() => {
        const prevHwnd = iosMirrorHwnd;
        refreshIos();
        // When the window first appears, trigger a resize (in case iosWindowSync
        // already stopped before GStreamer created the window).
        if (iosMirrorHwnd !== null && prevHwnd === null) {
            console.log('[ios-mirror] window discovered by tracking — resizing');
            resizeIosMirrorWindow();
        }
        onUpdate?.();
    }, 300);
}

export function stopIosTracking(): void {
    if (iosPollTimer) {
        clearInterval(iosPollTimer);
        iosPollTimer = null;
    }
    iosMirrorHwnd = null;
    iosCurrentRect = null;
    iosUxplayPid = null;
    iosChildPids.clear();
    lastTitleSetAt = 0;
    iosSizeApplied = false;
}

export function getIosMirrorRect(): MirrorRect | null {
    return iosCurrentRect;
}

export function refreshIosMirrorRect(): void {
    refreshIos();
}

// ── iOS mirror window resize + position ──────────────────────────────────────
// GStreamer creates the video window at its default size and position.
// This resizes it to match the iPhone's screen and positions it next to the
// controls toolbar.

const IPHONE_PRO = { w: 420, h: 910 };
const MIRROR_GAP = 8;
const MIRROR_PADDING = 24;

let toolbarBounds: { x: number; y: number; width: number; height: number } | null = null;

export function setToolbarBounds(bounds: { x: number; y: number; width: number; height: number }): void {
    toolbarBounds = bounds;
}

// ── Native window icon injection ─────────────────────────────────────────────
// scrcpy.exe and uxplay.exe are separate processes, so their windows carry
// those executables' icons. WM_SETICON lets us override the icon on a window
// we do not own — the handle stays valid as long as this process keeps it
// alive, so the icons are loaded once per flavour and cached for the process
// lifetime, and never passed to DestroyIcon (freeing them would leave the
// windows with a dangling icon handle and a taskbar that renders garbage).
//
// The cache is keyed by flavour because the Android and iOS windows get
// different artwork: icon-android.ico and icon-ios.ico.
const mirrorIconCache = new Map<IconFlavor, { big: number; small: number }>();
const mirrorIconAttempted = new Set<IconFlavor>();

function loadMirrorIcons(flavor: MirrorFlavor): { big: number; small: number } | null {
    const cached = mirrorIconCache.get(flavor);
    if (cached) return cached;
    if (mirrorIconAttempted.has(flavor)) return null;
    mirrorIconAttempted.add(flavor);

    try {
        // Only a structurally valid .ico is usable here: verified that
        // LoadImageW returns NULL for a .png, so a PNG-only asset set would
        // silently no-op. getAppIconStatus() resolves the path, validates the
        // header, and logs the reason when the asset is missing or malformed.
        const { icoPath } = getAppIconStatus(flavor);
        if (!icoPath) {
            console.log(`[window-icon] ${flavor}: no valid .ico - native mirror window keeps its default icon`);
            return null;
        }

        const big = LoadImageW(NULL_HWND, icoPath, IMAGE_ICON, 32, 32, LR_LOADFROMFILE);
        const small = LoadImageW(NULL_HWND, icoPath, IMAGE_ICON, 16, 16, LR_LOADFROMFILE);
        if (!big) {
            console.warn('[window-icon] LoadImageW failed for', icoPath,
                '- the file passed header validation but Windows rejected it');
            return null;
        }

        const icons = { big: Number(big), small: small ? Number(small) : Number(big) };
        mirrorIconCache.set(flavor, icons);
        console.log(`[window-icon] ${flavor}: loaded ${icoPath} -> hIcon big ${icons.big} small ${icons.small}`);
        return icons;
    } catch (e) {
        console.error(`[window-icon] ${flavor}: icon load failed:`, e);
        return null;
    }
}

// Apply a flavour's icon to a native mirror window. Best effort: returns false
// when no icon file is present so a missing asset never breaks mirroring.
//
// Safe to call repeatedly: LoadImageW runs once per flavour (see the cache
// above) and re-sending WM_SETICON is idempotent. Re-applying on each tracking
// tick is deliberate — scrcpy and GStreamer can reset their own icon after the
// window appears, and this puts ours back.
export function applyMirrorIcon(hwnd: number, flavor: MirrorFlavor): boolean {
    const icons = loadMirrorIcons(flavor);
    if (icons === null) return false;
    try {
        // ICON_BIG drives the taskbar entry and the Alt+Tab thumbnail;
        // ICON_SMALL drives the title bar and the tray.
        SendMessageW(hwnd, WM_SETICON, ICON_BIG, icons.big);
        SendMessageW(hwnd, WM_SETICON, ICON_SMALL, icons.small);
        console.log(`[window-icon] ${flavor}: set icon on hwnd ${hwnd} (hIcon ${icons.big})`);
        return true;
    } catch (e) {
        console.warn(`[window-icon] ${flavor}: WM_SETICON failed for hwnd ${hwnd}:`, e);
        return false;
    }
}

// Read the primary display's usable area. workArea excludes the taskbar and
// other app bars, so anchoring to it guarantees the title bar stays reachable.
// Returns null if electron is unavailable (unit tests, headless start-up).
function getPrimaryWorkArea(): { workArea: PlacementRect; scaleFactor: number } | null {
    try {
        const { screen } = require('electron') as typeof import('electron');
        const display = screen.getPrimaryDisplay();
        return {
            workArea: { ...display.workArea },
            scaleFactor: display.scaleFactor || 1,
        };
    } catch (e) {
        console.error('[window-tracker] could not read display work area:', e);
        return null;
    }
}

// Read a window's current size in DIPs. GetWindowRect reports physical pixels
// while electron's workArea/toolbar rects are DIPs, so the two must be
// reconciled before they are compared.
function getWindowSizeDip(hwnd: number, scaleFactor: number): { width: number; height: number } | null {
    try {
        const buf = Buffer.alloc(16);
        if (!GetWindowRect(hwnd, buf)) return null;
        return {
            width: (buf.readInt32LE(8) - buf.readInt32LE(0)) / scaleFactor,
            height: (buf.readInt32LE(12) - buf.readInt32LE(4)) / scaleFactor,
        };
    } catch {
        return null;
    }
}

/**
 * Single native move/resize call for a mirror window.
 *
 * Exactly one SetWindowPos per invocation on purpose: back-to-back
 * SetWindowPos calls against a GStreamer swapchain window have crashed
 * uxplay with 0xC0000005, so positioning and resizing are fused into one
 * call rather than issued as two.
 *
 * `targetSize` null means move-only — SWP_NOSIZE is set and cx/cy are 0, so
 * the window keeps the size its sink chose and the phone's aspect ratio is
 * never stretched.
 */
function positionMirrorWindow(
    hwnd: number,
    tag: string,
    targetSize: { width: number; height: number } | null
): boolean {
    const primary = getPrimaryWorkArea();
    if (primary === null) return false;
    const { workArea, scaleFactor } = primary;

    try {
        const currentSize = targetSize === null ? getWindowSizeDip(hwnd, scaleFactor) : null;

        // Placement is computed in DIPs so the geometry matches the toolbar
        // rect and the work area exactly.
        const placement = computeMirrorPlacement({
            workArea,
            toolbarBounds,
            size: targetSize,
            currentSize,
            gap: MIRROR_GAP,
            padding: MIRROR_PADDING,
        });

        // SetWindowPos works in physical pixels, so scale the DIP result.
        const physX = Math.round(placement.x * scaleFactor);
        const physY = Math.round(placement.y * scaleFactor);
        const moveOnly = placement.moveOnly;
        const physW = moveOnly ? 0 : Math.round(placement.width * scaleFactor);
        const physH = moveOnly ? 0 : Math.round(placement.height * scaleFactor);

        console.log(`[window-tracker] Smart positioning (${tag}): Toolbar at x=${toolbarBounds?.x}, y=${toolbarBounds?.y}` +
            ` w=${toolbarBounds?.width}, h=${toolbarBounds?.height}. Placing mirror at x=${physX}, y=${physY}` +
            ` side=${placement.side}${placement.flipped ? ' (flipped)' : ''}` +
            ` workArea: x=${workArea.x}, y=${workArea.y}, w=${workArea.width}, h=${workArea.height}` +
            ` scale=${scaleFactor}` +
            (moveOnly ? ' move-only (SWP_NOSIZE)' : ` size=${physW}x${physH}${placement.scaled ? ' (scaled to fit)' : ''}`) +
            (placement.clamped ? ' (clamped)' : ''));

        let flags = SWP_NOZORDER | SWP_SHOWWINDOW | SWP_NOACTIVATE;
        if (moveOnly) flags |= SWP_NOSIZE;

        const ok = SetWindowPos(hwnd, NULL_HWND, physX, physY, physW, physH, flags);

        if (ok) {
            console.log(`[window-tracker] ${tag}: SetWindowPos ok -> x=${physX}, y=${physY}`,
                moveOnly ? '(size unchanged)' : `w=${physW}, h=${physH}`);
        } else {
            console.warn(`[window-tracker] ${tag}: SetWindowPos returned false for hwnd ${hwnd}`,
                `target x=${physX} y=${physY} w=${physW} h=${physH} flags=0x${flags.toString(16)}`);
        }

        return ok;
    } catch (e) {
        console.error(`[window-tracker] ${tag}: positioning failed:`, e);
        return false;
    }
}

// ── Android (scrcpy) ─────────────────────────────────────────────────────────
// scrcpy sizes its own window from the device's aspect ratio at spawn, so this
// is always a move-only placement. It exists because the spawn-time
// --window-x/--window-y snapshot goes stale as soon as the user drags the
// toolbar.
let androidPositioned = false;

export function positionAndroidMirrorWindow(): boolean {
    if (mirrorHwnd === null) return false;
    applyMirrorIcon(mirrorHwnd, 'android');
    const ok = positionMirrorWindow(mirrorHwnd, 'android', null);
    // Only latch on success, so a failed SetWindowPos is retried on the next
    // tick instead of leaving the window parked wherever scrcpy put it.
    if (ok) androidPositioned = true;
    return ok;
}

// Called from the scrcpy rect poller the moment the window is first found, so
// the initial placement does not depend on scrcpy's own CLI flags.
export function positionAndroidMirrorIfNeeded(): boolean {
    if (mirrorHwnd === null || androidPositioned) return false;
    return positionAndroidMirrorWindow();
}

// ── iOS (UxPlay/GStreamer) ───────────────────────────────────────────────────
// Size-once-then-move-only. GStreamer creates the window at the raw stream
// resolution, which is correct in aspect ratio but tiny on scaled displays, so
// the first placement asserts a phone-shaped size. Every later placement is
// move-only so re-positioning can never stretch the video.
let iosSizeApplied = false;

export function resizeIosMirrorWindow(): boolean {
    const h = findIosMirrorWindow();
    if (h === null) return false;
    iosMirrorHwnd = h;

    const targetSize = iosSizeApplied ? null : { width: IPHONE_PRO.w, height: IPHONE_PRO.h };
    applyMirrorIcon(h, 'ios');
    const ok = positionMirrorWindow(h, 'ios', targetSize);
    if (ok) iosSizeApplied = true;

    // Re-apply title — GStreamer may reset it after resize
    try { SetWindowTextW(h, IOS_MIRROR_TITLE); } catch { /* best effort */ }

    return ok;
}

// Move-only reposition of the iOS mirror, used when the toolbar is dragged.
// Safe to call repeatedly; it never touches the window's size.
export function repositionIosMirrorWindow(): boolean {
    if (iosMirrorHwnd === null) return false;
    return positionMirrorWindow(iosMirrorHwnd, 'ios', null);
}

// Reset the found-window cache so the next poll re-discovers the window
// (useful after UxPlay restarts with a new sink).
export function resetIosWindowCache(): void {
    cachedIosHwnd = null;
    iosMirrorHwnd = null;
    iosCurrentRect = null;
    iosSizeApplied = false;
}
