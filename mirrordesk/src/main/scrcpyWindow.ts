import koffi from 'koffi';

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

const MIRROR_TITLE = 'Mirra Mirror';
const WM_CLOSE = 0x0010;
const SW_MINIMIZE = 6;
const SW_RESTORE = 9;
const HWND_TOPMOST = -1;
const HWND_NOTOPMOST = -2;
const HWND_TOP = 0;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOACTIVATE = 0x0010;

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
    onUpdate?.();
    pollTimer = setInterval(() => {
        refresh();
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

let toolbarBounds: { x: number; y: number; width: number; height: number } | null = null;

export function setToolbarBounds(bounds: { x: number; y: number; width: number; height: number }): void {
    toolbarBounds = bounds;
}

export function resizeIosMirrorWindow(): boolean {
    const h = findIosMirrorWindow();
    if (h === null) return false;
    iosMirrorHwnd = h;
    try {
        const { w, h: winH } = IPHONE_PRO;

        // Position: place the mirror window to the right of the toolbar,
        // vertically centered on the toolbar. If no toolbar bounds, use
        // the primary display's work area left edge + 100px.
        let posX: number;
        let posY: number;
        if (toolbarBounds) {
            posX = toolbarBounds.x + toolbarBounds.width + 6;
            posY = Math.round(toolbarBounds.y + (toolbarBounds.height - winH) / 2);
        } else {
            const { screen } = require('electron') as typeof import('electron');
            const primary = screen.getPrimaryDisplay().workArea;
            posX = primary.x + 100;
            posY = Math.round(primary.y + (primary.height - winH) / 2);
        }

        // Ensure the window is within screen bounds
        const { screen } = require('electron') as typeof import('electron');
        const displays = screen.getAllDisplays();
        let onScreen = false;
        for (const d of displays) {
            const wa = d.workArea;
            if (posX + w > wa.x && posX < wa.x + wa.width &&
                posY + winH > wa.y && posY < wa.y + wa.height) {
                onScreen = true;
                break;
            }
        }
        if (!onScreen) {
            const wa = screen.getPrimaryDisplay().workArea;
            posX = Math.round(wa.x + (wa.width - w) / 2);
            posY = Math.round(wa.y + (wa.height - winH) / 2);
        }

        // Resize AND move in one call
        const ok = SetWindowPos(h, HWND_TOP, posX, posY, w, winH, SWP_NOACTIVATE);
        if (ok) {
            console.log('[ios-mirror] moved+resized window', h, 'to', posX, posY, w, 'x', winH);
        } else {
            console.warn('[ios-mirror] SetWindowPos returned false for', h);
        }

        // Re-apply title — GStreamer may reset it after resize
        try { SetWindowTextW(h, IOS_MIRROR_TITLE); } catch { /* best effort */ }

        return ok;
    } catch (e) {
        console.error('[ios-mirror] resize failed:', e);
        return false;
    }
}

// Reset the found-window cache so the next poll re-discovers the window
// (useful after UxPlay restarts with a new sink).
export function resetIosWindowCache(): void {
    cachedIosHwnd = null;
    iosMirrorHwnd = null;
    iosCurrentRect = null;
}
