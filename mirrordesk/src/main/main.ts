import { app, BrowserWindow, ipcMain, dialog, shell, clipboard, nativeImage, screen } from 'electron';
import { spawn, execSync } from 'child_process';
import path from 'path';
import fs from 'fs';
import { networkInterfaces } from 'os';
import Store from 'electron-store';
import { listIosDevices, takeIosScreenshot, isPymobiledeviceInstalled } from './ios-utils';
import { createTouchOverlayManager } from './touchOverlay';
import { createIosWindowSync } from './iosWindowSync';
import { getAppIconStatus, getCurrentFlavor, getAppIconBaseDir } from './appIcon';
import { appUserModelIdFor } from './appIdentity';
import {
    getMirrorRect,
    refreshMirrorRect,
    setMirrorTopmost,
    restoreMirror,
    closeMirrorGracefully,
    startTracking,
    stopTracking,
    raiseIosMirrorWindow,
    startIosTracking,
    stopIosTracking,
    setIosMirrorPid,
    resetIosWindowCache,
    setToolbarBounds,
    getIosMirrorRect,
    refreshIosMirrorRect,
    resizeIosMirrorWindow,
    positionAndroidMirrorWindow,
    repositionIosMirrorWindow,
} from './scrcpyWindow';

app.commandLine.appendSwitch('disable-gpu-sandbox');
app.commandLine.appendSwitch('disable-software-rasterizer');

const store: any = new Store();
const isDev = process.env.NODE_ENV === 'development';
let mainWindow: BrowserWindow | null = null;
let scrcpyProcess: ReturnType<typeof spawn> | null = null;
let screenshotPopupWindow: BrowserWindow | null = null;
let pendingScreenshotPath: string | null = null;
let pendingScreenshotBase64: string | null = null;
let recordingFilePath: string | null = null;
let uxplayProcess: ReturnType<typeof spawn> | null = null;
const suppressedProcs = new Set<any>();
let ipcInitialized = false;
let isCapturingScreenshot = false;
let isTogglingRecord = false;

// --- Firewall auto-setup (Windows) ---
const AIRPLAY_RULE_NAME = 'Mirra AirPlay';
const AIRPLAY_PORTS = '7000-7002';
const MDNS_PORT = '5353'; // mDNS (multicast DNS) used by AirPlay for device discovery
let firewallChecked = false;

function checkFirewallRule(ruleName: string): boolean {
    try {
        const out = execSync(
            `netsh advfirewall firewall show rule name="${ruleName}"`,
            { windowsHide: true, timeout: 5000 }
        ).toString();
        return out.includes(ruleName);
    } catch {
        return false;
    }
}

function addFirewallRuleElevated(ruleName: string, protocol: string, ports: string): boolean {
    // Use powershell.exe explicitly — execSync runs through cmd.exe which
    // does not recognize the PowerShell-only 'Start-Process' cmdlet.
    const inner = `Start-Process -FilePath netsh -ArgumentList 'advfirewall firewall add rule name=\\"${ruleName}\\" dir=in action=allow protocol=${protocol} localport=${ports}' -Verb RunAs -WindowStyle Hidden -Wait`;
    const psCmd = `powershell -NoProfile -Command "${inner.replace(/"/g, '\\"')}"`;
    try {
        execSync(psCmd, { windowsHide: true, timeout: 15000 });
        return true;
    } catch {
        return false;
    }
}

function ensureFirewallRulesSync(): { tcpExists: boolean; udpExists: boolean; mdnsExists: boolean; created: boolean } {
    const tcpExists = checkFirewallRule(`${AIRPLAY_RULE_NAME} TCP`);
    const udpExists = checkFirewallRule(`${AIRPLAY_RULE_NAME} UDP`);
    const mdnsExists = checkFirewallRule(`${AIRPLAY_RULE_NAME} mDNS`);

    if (tcpExists && udpExists && mdnsExists) {
        console.log('[firewall] AirPlay + mDNS rules already exist');
        return { tcpExists, udpExists, mdnsExists, created: true };
    }

    let created = false;
    if (!tcpExists) {
        const ok = addFirewallRuleElevated(`${AIRPLAY_RULE_NAME} TCP`, 'TCP', AIRPLAY_PORTS);
        console.log('[firewall] TCP rule:', ok ? 'created' : 'failed');
        if (ok) created = true;
    }
    if (!udpExists) {
        const ok = addFirewallRuleElevated(`${AIRPLAY_RULE_NAME} UDP`, 'UDP', AIRPLAY_PORTS);
        console.log('[firewall] UDP rule:', ok ? 'created' : 'failed');
        if (ok) created = true;
    }
    if (!mdnsExists) {
        // mDNS uses UDP 5353 for Bonjour/AirPlay device discovery.
        // Without this rule, the iPhone cannot see 'Mirra Cast' in Screen Mirroring.
        const ok = addFirewallRuleElevated(`${AIRPLAY_RULE_NAME} mDNS`, 'UDP', MDNS_PORT);
        console.log('[firewall] mDNS rule:', ok ? 'created' : 'failed');
        if (ok) created = true;
    }

    return { tcpExists: tcpExists || created, udpExists: udpExists || created, mdnsExists: mdnsExists || created, created };
}

function ensureFirewallRules(): void {
    if (firewallChecked || process.platform !== 'win32') return;
    firewallChecked = true;

    (async () => {
        const result = ensureFirewallRulesSync();
        if (!result.created) {
            mainWindow?.webContents.send('ios:mirror-instruction', {
                msg: 'Windows Firewall blocked AirPlay ports. Please allow Mirra when prompted, or run as Administrator once.'
            });
        }
    })();
}

const ts = () => {
    const d = new Date();
    return d.toLocaleTimeString('en-GB', { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
};

// Explicit AppUserModelID.
//
// Without this, a dev run (`electron .`) is identified as electron.exe, so
// Windows draws the Electron icon on the taskbar button and ignores the icon
// set on BrowserWindow. Claiming our own AUMID makes the taskbar use the
// window icon, which is what makes the logo show up before packaging.
//
// The id is per-flavour. Only the combined build is packaged now, so
// getCurrentFlavor() resolves to 'main' and this is always com.mirra.app.
// tests/appIdentity.test.ts asserts it matches electron-builder.yml.
app.setAppUserModelId(appUserModelIdFor(getCurrentFlavor()));

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
    app.quit();
} else {
    app.on('second-instance', () => {
        if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
        }
    });
}

const getAdbPath = () => {
    return app.isPackaged
        ? path.join(process.resourcesPath, 'scrcpy', 'adb.exe')
        : path.join(__dirname, '../../resources/scrcpy/adb.exe');
};

const getScrcpyPath = () => {
    return app.isPackaged
        ? path.join(process.resourcesPath, 'scrcpy', 'scrcpy.exe')
        : path.join(__dirname, '../../resources/scrcpy/scrcpy.exe');
};

// App icon resolution + validation lives in appIcon.ts, shared with the native
// scrcpy/UxPlay windows so the asset is inspected once and a bad file logs one
// clear reason instead of failing silently inside LoadImageW.
async function loadWithRetry(win: BrowserWindow, url: string, maxRetries = 15, delayMs = 300) {
    for (let i = 0; i < maxRetries; i++) {
        try {
            await win.loadURL(url);
            return;
        } catch (err) {
            console.log(`[main] loadURL attempt ${i + 1} failed, retrying...`);
            await new Promise(r => setTimeout(r, delayMs));
        }
    }
    await win.loadURL(url);
}

async function detectDevPort(): Promise<number> {
    const ports = [5580];
    // Retry up to 20 times (total ~10s) to wait for Vite to start
    for (let attempt = 0; attempt < 20; attempt++) {
        for (const port of ports) {
            try {
                const http = await import('http');
                const ok = await new Promise<boolean>((resolve) => {
                    const req = http.get(`http://127.0.0.1:${port}/`, { timeout: 2000 }, (res) => {
                        let body = '';
                        res.on('data', (d: Buffer) => { body += d.toString(); if (body.length > 2048) res.destroy(); });
                        res.on('end', () => {
                            resolve(body.includes('vite') || body.includes('/@vite'));
                        });
                        res.on('close', () => {
                            resolve(body.includes('vite') || body.includes('/@vite'));
                        });
                    });
                    req.on('error', () => resolve(false));
                    req.on('timeout', () => { req.destroy(); resolve(false); });
                });
                if (ok) {
                    console.log('[main] detected Vite dev server on port', port);
                    return port;
                }
            } catch { /* port not available, try next */ }
        }
        await new Promise(r => setTimeout(r, 500));
    }
    return 5580;
}

async function createWindow() {
    console.time('[main] window-to-visible');

    // Logged explicitly because a packaged build that cannot find its icon
    // fails silently: Electron falls back to its default icon and there is
    // nothing in the log to explain it. Reports the flavour, the search root
    // (process.resourcesPath when packaged, the repo's resources/ in dev) and
    // whether the resolved file is actually on disk.
    {
        const status = getAppIconStatus(getCurrentFlavor());
        console.log(
            '[icon] flavour:', status.flavor,
            '| base:', getAppIconBaseDir(),
            '| resolved:', status.electronPath,
            '| exists:', status.electronPath ? fs.existsSync(status.electronPath) : false,
            '| validIco:', status.icoPath !== null
        );
    }

    mainWindow = new BrowserWindow({
        width: 64,
        height: 500,
        minWidth: 64,
        maxWidth: 64,
        resizable: false,
        autoHideMenuBar: true,
        title: 'Mirra',
        frame: false,
        // Same icon for the title bar and the taskbar. Defaults to the running
        // flavour, which is 'main' (icon.ico) in dev and in the combined build,
        // and the matching icon in the Android/iOS packages.
        icon: getAppIconStatus(getCurrentFlavor()).electronPath ?? undefined,
        backgroundColor: store.get('theme', 'dark') === 'light' ? '#f7f7f8' : '#111114',
        show: false,
        roundedCorners: true,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false
        }
    });

    mainWindow.setMenuBarVisibility(false);
    mainWindow.setAutoHideMenuBar(true);

    const savedBounds = store.get('windowBounds') as { x: number; y: number; width: number; height: number } | undefined;
    if (savedBounds) {
        mainWindow.setBounds({
            x: savedBounds.x,
            y: savedBounds.y,
            width: 64,
            height: 500,
        });
    }

    const savedAlwaysOnTop = store.get('alwaysOnTop', false) as boolean;
    mainWindow.setAlwaysOnTop(savedAlwaysOnTop);

    // Forward main toolbar renderer console to main terminal for diagnostics
    mainWindow.webContents.on('console-message', (event: any) => {
        console.log(`[${ts()}] [main-console:${event.level}] ${event.message} (${event.sourceId}:${event.lineNumber})`);
    });

    // Reposition the live mirror windows when the toolbar is dragged. The
    // Electron 'moved' event fires repeatedly during a drag, so this is
    // debounced into a single trailing SetWindowPos — back-to-back
    // SetWindowPos calls against the GStreamer swapchain window have crashed
    // uxplay with 0xC0000005.
    let toolbarMoveTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleMirrorReposition = () => {
        if (toolbarMoveTimer) clearTimeout(toolbarMoveTimer);
        toolbarMoveTimer = setTimeout(() => {
            toolbarMoveTimer = null;
            try {
                positionAndroidMirrorWindow();
                repositionIosMirrorWindow();
            } catch (e) {
                console.error('[window-tracker] reposition after toolbar move failed:', e);
            }
        }, 200);
    };

    mainWindow.on('moved', () => {
        if (mainWindow) {
            const b = mainWindow.getBounds();
            store.set('windowBounds', { x: b.x, y: b.y, width: b.width, height: b.height });
            setToolbarBounds(b);
            scheduleMirrorReposition();
        }
    });

    // Push initial toolbar bounds for iOS mirror positioning. Use the real
    // window rect — the iOS placement math anchors the mirror's top edge to
    // the work area, so a stale height here is what pushes it off-screen.
    setToolbarBounds(mainWindow.getBounds());

    mainWindow.on('restore', () => restoreMirror());
    mainWindow.on('focus', () => restoreMirror());

    // Show the toolbar once the first frame is painted, or after a
    // safety timeout so the window isn't invisible for too long in dev.
    let shown = false;
    const showWindow = () => {
        if (shown) return;
        shown = true;
        mainWindow?.show();
        mainWindow?.focus();
        console.timeEnd('[main] window-to-visible');
        console.log('[main] window shown');
    };
    mainWindow.once('ready-to-show', showWindow);
    setTimeout(showWindow, 3000);

    // Diagnostic: surface renderer/GPU crash and load failures that never
    // reach the console-message channel (pure diagnostic, no behavior change)
    mainWindow.webContents.on('did-fail-load', (_e: any, code: number, desc: string, url: string) => {
        console.error(`[${ts()}] [main] did-fail-load:`, code, desc, url);
    });
    mainWindow.webContents.on('render-process-gone', (_e: any, details: any) => {
        console.error(`[${ts()}] [main] render-process-gone:`, JSON.stringify(details));
    });
    mainWindow.webContents.on('unresponsive', () => {
        console.error(`[${ts()}] [main] renderer unresponsive`);
    });
    mainWindow.webContents.on('preload-error', (_e: any, path: string, err: Error) => {
        console.error(`[${ts()}] [main] preload-error: ${path}`, err);
    });

    if (isDev) {
        try {
            const port = await detectDevPort();
            await loadWithRetry(mainWindow, `http://localhost:${port}`);
        } catch (err) {
            console.error('[main] load failed:', err);
        }
    } else {
        try {
            await mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
        } catch (err) {
            console.error('[main] load failed:', err);
        }
    }

    // Push the saved theme once the renderer is up (renderer's own
    // initTheme on mount is the primary path; this is a sync safety net).
    setTimeout(() => {
        mainWindow?.webContents.send('theme:changed', store.get('theme', 'dark'));
    }, 500);
}

app.whenReady().then(() => {
    createWindow();
    ensureFirewallRules();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

// Bounded raise/resize poll for UxPlay's video window. Stops itself the moment
// a client connects so external window management never collides with the
// video sink's own swapchain setup (0xC0000005 access-violation guard), and
// debounces resizes so two SetWindowPos calls can never land back-to-back.
const iosWindowSync = createIosWindowSync({}, {
    raise: () => {
        const raised = raiseIosMirrorWindow();
        console.log('[ios-mirror] raiseIosMirrorWindow returned', raised);
        return raised;
    },
    resize: () => resizeIosMirrorWindow(),
});

app.on('before-quit', () => {
    iosWindowSync.stop();
    stopIosTracking();
    touchOverlay.restoreAll().catch(() => { });
    if (scrcpyProcess) {
        scrcpyProcess.kill();
        scrcpyProcess = null;
    }
    if (uxplayProcess) {
        uxplayProcess.kill();
        uxplayProcess = null;
    }
});

function runAdbCommand(args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
        const adbPath = getAdbPath();
        const proc = spawn(adbPath, args);
        let out = '';
        let err = '';
        proc.stdout.on('data', (d) => out += d.toString());
        proc.stderr.on('data', (d) => err += d.toString());
        proc.on('close', (code) => {
            if (code === 0) resolve(out);
            else reject(err || out);
        });
    });
}

const touchOverlay = createTouchOverlayManager((args) => runAdbCommand(args));

// IPC Handlers
if (!ipcInitialized) {
ipcMain.handle('adb:devices', async () => {
    try {
        const out = await runAdbCommand(['devices', '-l']);
        const lines = out.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('List of'));
        return lines.map(line => {
            const [id] = line.split(/\s+/);
            const isWifi = id.includes(':');
            const modelMatch = line.match(/model:(\S+)/);
            return {
                id,
                isWifi,
                model: modelMatch ? modelMatch[1] : 'Unknown'
            };
        }).filter(d => d.id !== 'offline');
    } catch (e) {
        console.error(e);
        return [];
    }
});

ipcMain.handle('adb:device-status', async (_, deviceId: string) => {
    try {
        const batteryOut = await runAdbCommand(['-s', deviceId, 'shell', 'dumpsys', 'battery']);
        const batteryLevelMatch = batteryOut.match(/level:\s+(\d+)/);
        const batteryLevel = batteryLevelMatch ? parseInt(batteryLevelMatch[1], 10) : 100;

        const modelOut = await runAdbCommand(['-s', deviceId, 'shell', 'getprop', 'ro.product.model']);
        const ipOut = await runAdbCommand(['-s', deviceId, 'shell', 'getprop', 'dhcp.wlan0.ipaddress']).catch(() => '');
        const ip = ipOut.trim() || await runAdbCommand(['-s', deviceId, 'shell', 'ip', '-f', 'inet', 'addr', 'show', 'wlan0']).then((data) => {
            const match = data.match(/inet\s+(\d+\.\d+\.\d+\.\d+)/);
            return match ? match[1] : '';
        }).catch(() => '');
        
        return {
            battery: batteryLevel,
            model: modelOut.trim(),
            isWifi: deviceId.includes(':'),
            ip: ip || undefined
        };
    } catch (e) {
        return null;
    }
});

ipcMain.handle('adb:enable-wifi', async (_, deviceId: string) => {
    try {
        const result = await runAdbCommand(['-s', deviceId, 'tcpip', '5555']);
        return { success: result.includes('restarting in TCP mode') || result.includes('restarting in tcp mode'), message: result };
    } catch (e: any) {
        return { success: false, message: e.toString() };
    }
});

ipcMain.handle('adb:discover-ip', async (_, deviceId: string) => {
    try {
        const ipOut = await runAdbCommand(['-s', deviceId, 'shell', 'getprop', 'dhcp.wlan0.ipaddress']).catch(() => '');
        if (ipOut.trim()) {
            return { success: true, ip: ipOut.trim() };
        }
        const fallback = await runAdbCommand(['-s', deviceId, 'shell', 'ip', '-f', 'inet', 'addr', 'show', 'wlan0']);
        const match = fallback.match(/inet\s+(\d+\.\d+\.\d+\.\d+)/);
        return { success: Boolean(match), ip: match?.[1] || '' };
    } catch (e: any) {
        return { success: false, ip: '', message: e.toString() };
    }
});

ipcMain.handle('adb:connect-wifi', async (_, ipPort: string) => {
    try {
        const result = await runAdbCommand(['connect', ipPort]);
        return { success: result.includes('connected'), message: result };
    } catch (e: any) {
        return { success: false, message: e.toString() };
    }
});

ipcMain.handle('adb:keep-awake', async (_, deviceId: string, state: boolean) => {
    const val = state ? '3' : '0';
    try {
        await runAdbCommand(['-s', deviceId, 'shell', 'settings', 'put', 'global', 'stay_on_while_plugged_in', val]);
        return true;
    } catch {
        return false;
    }
});

// Open the screenshot preview popup (Copy / Save As buttons) over the mirror
// window. Shared by the Android (scrcpy) and iOS (pymobiledevice3) paths.
function showScreenshotPopup(base64Image: string, tempPath: string): void {
    // Close any existing popup first so rapid captures never stack up
    // overlapping windows with the older one stuck underneath.
    if (screenshotPopupWindow && !screenshotPopupWindow.isDestroyed()) {
        screenshotPopupWindow.close();
        screenshotPopupWindow = null;
    }

    pendingScreenshotPath = tempPath;
    pendingScreenshotBase64 = base64Image;

    const t0 = Date.now();
    const popupW = 280;
    const popupH = 200;
    let popupX = 0;
    let popupY = 0;
    // Try Android mirror rect first, then iOS mirror rect
    refreshMirrorRect();
    let rect = getMirrorRect();
    if (!rect) {
        refreshIosMirrorRect();
        rect = getIosMirrorRect();
    }
    console.log('[screenshot] mirror rect:', JSON.stringify(rect));
    if (rect) {
        // GetWindowRect returns physical pixels; BrowserWindow x/y use DIPs.
        // Convert before computing so the popup truly centers on the mirror.
        const lt = screen.screenToDipPoint({ x: rect.left, y: rect.top });
        const rb = screen.screenToDipPoint({ x: rect.right, y: rect.bottom });
        popupX = Math.round(lt.x + (rb.x - lt.x - popupW) / 2);
        popupY = Math.round(lt.y + (rb.y - lt.y - popupH) / 2);
        const display = screen.getDisplayMatching({
            x: lt.x, y: lt.y,
            width: rb.x - lt.x, height: rb.y - lt.y
        });
        const wa = display.workArea;
        popupX = Math.max(wa.x, Math.min(popupX, wa.x + wa.width - popupW));
        popupY = Math.max(wa.y, Math.min(popupY, wa.y + wa.height - popupH));
        console.log('[screenshot] popup centered over mirror window at (dip)', popupX, popupY);
    } else if (mainWindow) {
        const tb = mainWindow.getBounds();
        popupX = Math.round(tb.x + (tb.width - popupW) / 2);
        popupY = Math.round(tb.y + (tb.height - popupH) / 2);
        console.log('[screenshot] mirror rect unavailable, centered on toolbar window');
    }

    if (!mainWindow) return;

    screenshotPopupWindow = new BrowserWindow({
        width: popupW,
        height: popupH,
        x: popupX,
        y: popupY,
        frame: false,
        transparent: true,
        type: 'toolbar',
        alwaysOnTop: true,
        resizable: false,
        skipTaskbar: true,
        show: false,
        focusable: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false
        }
    });

    // Load the popup from the built bundle, NOT the Vite dev server —
    // Vite page loads can hang for 10-40s in Electron on Windows
    // (HMR websocket/proxy/queue), which was making the popup appear
    // late or never. The built bundle loads from disk in ~200ms.
    const rendererIndex = path.join(__dirname, '../../dist/index.html');
    if (fs.existsSync(rendererIndex)) {
        screenshotPopupWindow.loadFile(rendererIndex, { hash: 'screenshot-popup' });
    } else {
        screenshotPopupWindow.loadURL('http://localhost:5580/#screenshot-popup');
    }

    // Show once the first frame is painted — showing a transparent window
    // before it has content makes it invisible on Windows (DWM never
    // composites it). By ready-to-show the image is already pushed, so
    // the popup appears fully rendered.
    screenshotPopupWindow.once('ready-to-show', () => {
        screenshotPopupWindow?.show();
        screenshotPopupWindow?.setAlwaysOnTop(true, 'screen-saver', 1);
        screenshotPopupWindow?.moveTop();
        console.log(`[${ts()}] [screenshot] popup shown on ready-to-show (+${Date.now() - t0}ms)`);
    });

    // Forward renderer console to main terminal for diagnostics
    screenshotPopupWindow.webContents.on('console-message', (event: any) => {
        console.log(`[${ts()}] [popup-console:${event.level}] ${event.message} (${event.sourceId}:${event.lineNumber})`);
    });

    screenshotPopupWindow.webContents.on('did-fail-load', (_e: any, code: number, desc: string, url: string) => {
        console.error(`[${ts()}] [screenshot] popup load FAILED:`, code, desc, url);
    });

    // Push image data immediately when renderer is ready
    screenshotPopupWindow.webContents.once('did-finish-load', () => {
        console.log(`[${ts()}] [screenshot] did-finish-load, pushing base64 to renderer (+${Date.now() - t0}ms)`);
        screenshotPopupWindow?.webContents.send('screenshot:data-push', {
            base64: base64Image,
            tempPath,
        });
        // Re-assert top position after content renders
        screenshotPopupWindow?.setAlwaysOnTop(true, 'screen-saver', 1);
        screenshotPopupWindow?.moveTop();
    });

    // Force to top after Direct3D settles
    setTimeout(() => {
        if (screenshotPopupWindow && !screenshotPopupWindow.isDestroyed()) {
            screenshotPopupWindow.setAlwaysOnTop(true, 'screen-saver', 1);
            screenshotPopupWindow.moveTop();
        }
    }, 200);

    setTimeout(() => {
        if (screenshotPopupWindow && !screenshotPopupWindow.isDestroyed()) {
            screenshotPopupWindow.setAlwaysOnTop(true, 'screen-saver', 1);
            screenshotPopupWindow.moveTop();
        }
    }, 500);

    console.log(`[${ts()}] [screenshot] step 5: popup created at`, popupX, popupY, '(dip)');

    screenshotPopupWindow.on('closed', () => {
        screenshotPopupWindow = null;
        pendingScreenshotPath = null;
        pendingScreenshotBase64 = null;
    });
}

ipcMain.handle('adb:screenshot', async (_, deviceId: string) => {
    if (isCapturingScreenshot) {
        console.log('[screenshot] already capturing, ignoring duplicate request');
        return { success: false, reason: 'already_capturing' };
    }
    isCapturingScreenshot = true;
    const t0 = Date.now();
    try {
        console.log(`[${ts()}] [screenshot] step 1: screencap on device`, deviceId);
        await runAdbCommand(['-s', deviceId, 'shell', 'screencap', '-p', '/sdcard/mirra_shot.png']);
        console.log(`[${ts()}] [screenshot] step 2: pulling to temp (+${Date.now() - t0}ms)`);
        const tempPath = path.join(app.getPath('temp'), 'mirra_shot.png');
        await runAdbCommand(['-s', deviceId, 'pull', '/sdcard/mirra_shot.png', tempPath]);
        console.log(`[${ts()}] [screenshot] step 3: cleanup on device (+${Date.now() - t0}ms)`);
        await runAdbCommand(['-s', deviceId, 'shell', 'rm', '/sdcard/mirra_shot.png']);

        pendingScreenshotPath = tempPath;
        console.log(`[${ts()}] [screenshot] step 4: pending screenshot stored at`, tempPath);

        // Quick screenshot mode: skip the popup, copy straight to clipboard
        const quickMode = store.get('quickScreenshotMode', false);
        if (quickMode) {
            const img = nativeImage.createFromPath(tempPath);
            clipboard.writeImage(img);
            mainWindow?.webContents.send('toast', {
                msg: 'Screenshot copied to clipboard', type: 'success'
            });
            console.log(`[${ts()}] [screenshot] quick mode: copied to clipboard (+${Date.now() - t0}ms)`);
            return { success: true, quickMode: true };
        }

        // Read image and encode to base64 immediately
        const imgBuffer = await fs.promises.readFile(tempPath);
        const base64Image = imgBuffer.toString('base64');
        console.log(`[${ts()}] [screenshot] encoded base64 length:`, base64Image.length, `(+${Date.now() - t0}ms)`);

        showScreenshotPopup(base64Image, tempPath);

        return { success: true };
    } catch (e: any) {
        console.error('[screenshot] handler threw:', e);
        throw new Error("Screenshot failed: " + e.toString());
    } finally {
        isCapturingScreenshot = false;
    }
});

// --- Full page (long) screenshot: auto-scroll + multi-capture + stitch ---
async function stitchImagesVertically(buffers: Buffer[], outPath: string): Promise<void> {
    const sharp = require('sharp');
    const metas = await Promise.all(buffers.map((b: Buffer) => sharp(b).metadata()));
    const totalHeight = metas.reduce((sum: number, m: any) => sum + (m.height ?? 0), 0);
    const width = metas[0].width ?? 1080;

    const composite: { input: Buffer; top: number; left: number }[] = [];
    let yOffset = 0;
    for (let i = 0; i < buffers.length; i++) {
        composite.push({ input: buffers[i], top: yOffset, left: 0 });
        yOffset += metas[i].height ?? 0;
    }

    await sharp({
        create: { width, height: totalHeight, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } }
    }).composite(composite).png().toFile(outPath);
}

async function imagesAreSimilar(a: Buffer, b: Buffer): Promise<boolean> {
    // Simple size comparison as a fast heuristic
    // (true pixel diff would need pixelmatch — keep simple for v1)
    return a.length === b.length;
}

ipcMain.handle('adb:long-screenshot', async (_e, deviceId: string) => {
    if (isCapturingScreenshot) {
        console.log('[long-screenshot] already capturing, ignoring duplicate request');
        return { success: false, reason: 'already_capturing' };
    }
    isCapturingScreenshot = true;
    try {
        const maxCaptures = 8;      // safety limit — stop after 8 scrolls
        const captures: Buffer[] = [];
        const tempDir = app.getPath('temp');

        for (let i = 0; i < maxCaptures; i++) {
            const shotPath = path.join(tempDir, `mirra_long_${i}.png`);
            await runAdbCommand(['-s', deviceId, 'shell', 'screencap', '-p', '/sdcard/mirra_long_tmp.png']);
            await runAdbCommand(['-s', deviceId, 'pull', '/sdcard/mirra_long_tmp.png', shotPath]);
            const buf = await fs.promises.readFile(shotPath);
            captures.push(buf);

            // Check if this capture is near-identical to the previous one
            // (means we've reached the bottom — stop scrolling)
            if (i > 0 && await imagesAreSimilar(captures[i - 1], buf)) {
                break;
            }

            // Scroll down using adb swipe (simulates a scroll gesture)
            await runAdbCommand(['-s', deviceId, 'shell', 'input', 'swipe', '500', '1800', '500', '400', '300']);
            await new Promise(r => setTimeout(r, 500));  // let UI settle
        }

        await runAdbCommand(['-s', deviceId, 'shell', 'rm', '/sdcard/mirra_long_tmp.png']).catch(() => {});

        // Stitch captures vertically using sharp
        const stitchedPath = path.join(tempDir, 'mirra_long_final.png');
        await stitchImagesVertically(captures, stitchedPath);

        // Reuse the exact same screenshot popup flow as regular screenshots
        const imgBuffer = await fs.promises.readFile(stitchedPath);
        showScreenshotPopup(imgBuffer.toString('base64'), stitchedPath);

        return { success: true, tempPath: stitchedPath };
    } catch (e: any) {
        console.error('[long-screenshot] failed:', e?.message ?? e);
        return { success: false, error: e?.message ?? String(e) };
    } finally {
        isCapturingScreenshot = false;
    }
});

// iOS: list connected iOS devices (via pymobiledevice3)
ipcMain.handle('ios:devices', async () => {
    try {
        const binaryPresent = isPymobiledeviceInstalled();
        const devices = await listIosDevices();
        console.log('[iOS] devices found:', devices.length, 'binaryPresent:', binaryPresent);
        // driversMissing: binary present but no devices enumerated — the device
        // is probably plugged in without Apple's USB drivers (e.g. missing the
        // "Apple Devices" app from the Microsoft Store).
        return { devices, binaryPresent, driversMissing: binaryPresent && devices.length === 0 };
    } catch (e) {
        console.error('[iOS] ios:devices handler error:', e);
        return { devices: [], binaryPresent: false, driversMissing: false };
    }
});

// iOS: take screenshot
ipcMain.handle('ios:screenshot', async (_event, udid: string) => {
    if (isCapturingScreenshot) {
        console.log('[screenshot] already capturing, ignoring duplicate request');
        return { success: false, reason: 'already_capturing' };
    }
    isCapturingScreenshot = true;
    try {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const tempPath = path.join(app.getPath('temp'), `ios_shot_${stamp}.png`);
        console.log('[ios-screenshot] request for device', udid, '->', tempPath);
        await takeIosScreenshot(udid, tempPath);
        console.log('[ios-screenshot] success:', tempPath);

        // Quick screenshot mode: skip the popup, copy straight to clipboard
        const quickMode = store.get('quickScreenshotMode', false);
        if (quickMode) {
            const img = nativeImage.createFromPath(tempPath);
            clipboard.writeImage(img);
            mainWindow?.webContents.send('toast', {
                msg: 'Screenshot copied to clipboard', type: 'success'
            });
            return { success: true, quickMode: true };
        }

        const imgBuffer = await fs.promises.readFile(tempPath);
        showScreenshotPopup(imgBuffer.toString('base64'), tempPath);
        return { success: true, tempPath };
    } catch (err: any) {
        console.error('[ios-screenshot] FAILED:', err.message);
        return { success: false, error: err.message };
    } finally {
        isCapturingScreenshot = false;
    }
});

// iOS: open the Apple Devices app page in the Microsoft Store
ipcMain.handle('ios:open-store', async () => {
    await shell.openExternal('ms-windows-store://pdp/?productid=9NP83LWLPZ9K');
});

ipcMain.handle('utils:save-file-dialog', async (_, defaultPath: string, filters: any[]) => {
    if (!mainWindow) return null;
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
        defaultPath,
        filters
    });
    return canceled ? null : filePath;
});

async function closeScrcpyAndWait(timeoutMs = 6000, suppress = true): Promise<void> {
    const proc = scrcpyProcess;
    if (!proc || proc.killed) return;
    scrcpyProcess = null;
    if (suppress) suppressedProcs.add(proc);
    closeMirrorGracefully();
    const killer = setTimeout(() => { if (!proc.killed) proc.kill(); }, timeoutMs);
    await new Promise<void>(resolve => proc.once('close', () => resolve()));
    clearTimeout(killer);
}

async function finalizeRecordingToFile(): Promise<string | null> {
    const temp = recordingFilePath;
    recordingFilePath = null;
    if (!temp) return null;
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const result = await dialog.showSaveDialog({
        title: 'Save Recording',
        defaultPath: path.join(app.getPath('videos'), `mirra_recording_${ts}.mp4`),
        filters: [{ name: 'MP4 Video', extensions: ['mp4'] }]
    });
    if (result.canceled || !result.filePath) {
        fs.rmSync(temp, { force: true });
        return null;
    }
    fs.copyFileSync(temp, result.filePath);
    fs.rmSync(temp, { force: true });
    return result.filePath;
}

ipcMain.handle('adb:record-start', async (_e, deviceId: string) => {
    if (isTogglingRecord) {
        console.log('[recording] already toggling, ignoring duplicate request');
        return { cancelled: true };
    }
    isTogglingRecord = true;
    try {
        const ts = new Date().toISOString().replace(/[:.]/g, '-');
        const temp = path.join(app.getPath('temp'), `mirra_recording_${ts}.mp4`);
        recordingFilePath = temp;

        await closeScrcpyAndWait();

        let touchesOn = false;
        try {
            touchesOn = await touchOverlay.enable(deviceId);
        } catch (e) {
            console.log('[recording] show_touches enable failed (non-fatal):', e);
        }

        await launchScrcpy(deviceId, [
            '--record', temp,
            '--record-format', 'mp4',
        ]);

        if (touchesOn) {
            mainWindow?.webContents.send('toast', { msg: 'Recording started — touch points visible', type: 'success' });
        }

        return { cancelled: false, filePath: temp };
    } finally {
        isTogglingRecord = false;
    }
});

ipcMain.handle('adb:record-stop', async (_e, deviceId: string) => {
    await closeScrcpyAndWait();
    try {
        await touchOverlay.restore(deviceId);
    } catch (e) {
        console.log('[recording] show_touches restore failed (non-fatal):', e);
    }
    const savedPath = await finalizeRecordingToFile();
    await launchScrcpy(deviceId);
    if (savedPath) mainWindow?.webContents.send('recording:saved', { filePath: savedPath });
    return { success: true, filePath: savedPath ?? undefined };
});

ipcMain.handle('utils:read-image', (_, imgPath: string) => {
    try {
        const data = fs.readFileSync(imgPath);
        const ext = path.extname(imgPath).toLowerCase();
        const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
        return `data:${mime};base64,${data.toString('base64')}`;
    } catch (e) {
        return null;
    }
});

ipcMain.handle('utils:get-path', (_, name: 'pictures' | 'videos') => {
    return app.getPath(name);
});

ipcMain.handle('utils:copy-image-clipboard', (_, imgPath: string) => {
    const fs = require('fs');
    if (fs.existsSync(imgPath)) {
        const { nativeImage } = require('electron');
        const img = nativeImage.createFromPath(imgPath);
        clipboard.writeImage(img);
        return true;
    }
    return false;
});

ipcMain.handle('utils:open-folder', (_, folderPath: string) => {
    shell.showItemInFolder(folderPath); // Note: showItemInFolder opens and selects
});

ipcMain.handle('utils:open-file', async (_, filePath: string) => {
    const err = await shell.openPath(filePath);
    return err ? { success: false, message: err } : { success: true };
});

ipcMain.handle('utils:copy-file', (_, src: string, dest: string) => {
    const fs = require('fs');
    try {
        fs.copyFileSync(src, dest);
        return true;
    } catch {
        return false;
    }
});

ipcMain.handle('store:get', (_, key: string, def?: any) => store.get(key, def));
ipcMain.handle('store:set', (_, key: string, val: any) => store.set(key, val));

// Quick screenshot mode setting (skip popup, copy straight to clipboard)
ipcMain.handle('settings:get-quick-screenshot', () => store.get('quickScreenshotMode', false));
ipcMain.handle('settings:set-quick-screenshot', (_e, val: boolean) => {
    store.set('quickScreenshotMode', !!val);
    return true;
});

// scrcpy.exe native mirror window
async function launchScrcpy(deviceId: string, extraArgs: string[] = []): Promise<boolean> {
    if (scrcpyProcess && !scrcpyProcess.killed) {
        console.log('[scrcpy] already running, ignoring start request');
        return false;
    }
    const scrcpyPath = getScrcpyPath();
    const args = ['-s', deviceId, '--stay-awake'];
    if (store.get('alwaysOnTop', false)) args.push('--always-on-top');
    if (mainWindow) {
        const tb = mainWindow.getBounds();
        args.push('--window-x', String(tb.x + tb.width + 8));
        args.push('--window-y', String(tb.y));
    }
    args.push('--max-size', '1080');
    args.push('--video-bit-rate', '8M');
    args.push('--max-fps', '60');
    args.push('--window-title', 'Mirra Mirror');
    args.push('--render-driver', 'opengl');
    if (extraArgs.length) args.push(...extraArgs);
    console.log('[scrcpy] launching', scrcpyPath, args.join(' '));

    const proc = spawn(scrcpyPath, args, {
        windowsHide: false,
        stdio: ['ignore', 'pipe', 'pipe']
    });
    scrcpyProcess = proc;

    startTracking();

    // Let scrcpy open its window, then briefly refocus the toolbar so
    // the always-on-top ordering settles correctly.
    setTimeout(() => {
        mainWindow?.blur();
        setTimeout(() => mainWindow?.focus(), 100);
    }, 1500);

    proc.on('error', (err) => {
        console.error('[scrcpy] spawn error:', err.message);
        if (scrcpyProcess === proc) scrcpyProcess = null;
        mainWindow?.webContents.send('scrcpy:error', err.message);
    });

    proc.stdout.on('data', (d) => {
        const text = d.toString();
        if (text.trim()) console.log('[scrcpy stdout]', text.trim());
    });

    proc.stderr.on('data', (d) => {
        const text = d.toString().trim();
        if (!text) return;
        console.error('[scrcpy stderr]', text);

        // Filter non-fatal warnings — scrcpy handles port retries itself.
        const ignoredPatterns = [
            'Could not listen on port',
            'bind:',
            'WARN:',
        ];
        const isIgnored = ignoredPatterns.some(p => text.includes(p));
        if (isIgnored) return;

        if (text.includes('ERROR:') || text.includes('error:')) {
            mainWindow?.webContents.send('scrcpy:error', text);
        }
    });

    proc.on('close', (code) => {
        console.log('[scrcpy] exited code:', code);
        if (scrcpyProcess === proc) scrcpyProcess = null;
        if (suppressedProcs.has(proc)) {
            suppressedProcs.delete(proc);
            return;
        }
        stopTracking();
        touchOverlay.restore(deviceId).catch((e) => console.log('[scrcpy] show_touches restore failed (non-fatal):', e));
        mainWindow?.webContents.send('scrcpy:stopped', { code });
    });

    return true;
}

ipcMain.handle('scrcpy:start', async (_event, deviceId: string) => {
    const ok = await launchScrcpy(deviceId);
    if (!ok) return { success: false, reason: 'already_running' };
    return { success: true };
});

ipcMain.handle('scrcpy:stop', async () => {
    if (scrcpyProcess) {
        const proc = scrcpyProcess;
        scrcpyProcess = null;
        closeMirrorGracefully();
        setTimeout(() => { if (!proc.killed) proc.kill(); }, 4000);
    }
    return { success: true };
});

ipcMain.handle('scrcpy:status', async () => {
    return { running: scrcpyProcess !== null && !scrcpyProcess.killed };
});

ipcMain.handle('window:set-always-on-top', (_e, value: boolean) => {
    mainWindow?.setAlwaysOnTop(value, 'floating');
    store.set('alwaysOnTop', value);
    setMirrorTopmost(value);
    return { success: true, value };
});

ipcMain.handle('window:get-always-on-top', () => {
    return store.get('alwaysOnTop', false) as boolean;
});

ipcMain.handle('window:close', () => {
    mainWindow?.close();
});

// Theme changes flow one way: renderer request → main flips + persists →
// 'theme:changed' broadcast → every renderer applies the class. This keeps
// the toolbar window, popup windows and the store in sync with a single
// source of truth.
ipcMain.handle('theme:toggle', () => {
    const current = store.get('theme', 'dark') as string;
    const next = current === 'dark' ? 'light' : 'dark';
    store.set('theme', next);
    mainWindow?.webContents.send('theme:changed', next);
    console.log('[theme] toggled to', next);
    return next;
});

// iOS: UxPlay AirPlay mirroring

// Session diagnostics for iOS mirroring. The packaged app has no console,
// so uxplay stdout/stderr and app-side lifecycle events are persisted here.
// When mirroring misbehaves this log shows exactly which stage failed
// (discovery / TCP connect / FairPlay handshake / video pipeline).
function getIosLogPath(): string {
    return path.join(app.getPath('userData'), 'logs', 'uxplay.log');
}

function iosLog(line: string): void {
    try {
        const stamped = `[${new Date().toISOString()}] ${line}`;
        console.log(stamped);
        fs.mkdirSync(path.dirname(getIosLogPath()), { recursive: true });
        fs.appendFileSync(getIosLogPath(), stamped + '\n');
    } catch { /* never let logging break mirroring */ }
}

function getUxplayPath(): string {
    const base = app.isPackaged
        ? process.resourcesPath
        : path.join(__dirname, '..', '..', 'resources');
    return path.join(base, 'ios', 'uxplay.exe');
}

function killUxplay(): void {
    iosWindowSync.stop();
    stopIosTracking();
    if (uxplayProcess && !uxplayProcess.killed) {
        uxplayProcess.kill();
    }
    uxplayProcess = null;
}

async function killUxplayWithWait(): Promise<void> {
    iosWindowSync.stop();
    stopIosTracking();
    if (uxplayProcess && !uxplayProcess.killed) {
        uxplayProcess.kill();
        uxplayProcess = null;
        await new Promise(r => setTimeout(r, 800));
    }
}

const UXPLAY_SINKS = ['glimagesink', 'd3d11videosink', 'autovideosink'];
let uxplaySinkIndex = 0; // 0 = glimagesink (OpenGL owns its window, avoids d3d11 swapchain conflicts); fallback: d3d11videosink, autovideosink
const PIPELINE_ERROR_RE = /could not link|not found|failed to create|cannot create|no element|could not create|not-negotiated|failed to initialize/i;
let uxplayRestarting = false;
let isStartingUxplay = false;
let iosRecordingBase: string | null = null;

function getWifiIP(): string | null {
    const nets = networkInterfaces();
    for (const name of Object.keys(nets)) {
        const isVirtual = /virtual|vmware|vbox|loopback|wsl|hyper/i.test(name);
        if (isVirtual) continue;
        for (const net of nets[name] ?? []) {
            if (net.family === 'IPv4' && !net.internal) {
                console.log('[ios-mirror] using network interface:', name, net.address);
                return net.address;
            }
        }
    }
    return null;
}

function spawnUxplay(mp4Base?: string): void {
    const uxplayPath = getUxplayPath();
    // Window title must differ from the Electron toolbar ('Mirra') — iOS
    // window management finds this window by title, and a shared name made
    // it raise/resize the toolbar instead of the mirror (blank-toolbar bug).
    //
    // Resolution: UxPlay's `-s wxh` is "request to client for video display
    // resolution" and its default is already 1920x1080@60. An earlier version
    // of this passed `-s 390x844`, mistaking it for the iPhone's screen size
    // — that made us *request* a 390x844 stream, which is what made the iOS
    // mirror blurry. Omitting the flag restores UxPlay's 1080p default.
    //
    // Do not add `-r` for resolution: in UxPlay `-r {R|L}` means Rotate
    // 90 degrees. Verify with `uxplay.exe --help` before changing these.
    const args = ['-n', 'Mirra Cast', '-fps', '60', '-vd', 'd3d11h264dec', '-p', '7000'];
    const sink = uxplaySinkIndex >= 0 ? UXPLAY_SINKS[Math.min(uxplaySinkIndex, UXPLAY_SINKS.length - 1)] : null;
    if (sink) args.push('-vs', sink);
    if (mp4Base) args.push('-mp4', mp4Base);
    const uxplayDir = path.dirname(uxplayPath);
    const proc = spawn(uxplayPath, args, {
        cwd: uxplayDir,
        windowsHide: false,
        env: {
            ...process.env,
            GST_DEBUG: '2',
            GST_PLUGIN_PATH: path.join(uxplayDir, 'lib', 'gstreamer-1.0'),
            PATH: uxplayDir + path.delimiter + (process.env.PATH || '')
        }
    });
    uxplayProcess = proc;
    iosLog(`spawn pid=${proc.pid} args="${args.join(' ')}" cwd=${uxplayDir} sink=${sink ?? 'default'}`);

    // Tell scrcpyWindow which PID to look for when finding the GStreamer video window
    setIosMirrorPid(proc.pid!);

    // Raise/resize UxPlay's video window on a bounded poll (1s ticks, max 30).
    // GStreamer's video sink creates the window; title-based FindWindowW may
    // not find it if the title differs, so we also fall back to size-based
    // window enumeration. The loop stops itself the moment a client connects.
    iosWindowSync.start();

    // Also start tracking the UxPlay window (by title or size) so that
    // getMirrorRect / refreshMirrorRect work for screenshot popup positioning.
    startIosTracking();

    const handleSinkFallback = (source: string) => {
        iosLog(`sink-fallback triggered via ${source}: index ${uxplaySinkIndex} -> ${uxplaySinkIndex + 1}`);
        if (uxplaySinkIndex < UXPLAY_SINKS.length - 1) {
            mainWindow?.webContents.send('ios:mirror-error', { detail: 'Video renderer failed. Trying fallback...' });
            uxplayRestarting = true;
            uxplaySinkIndex++;
            console.log('[ios-mirror] video pipeline failed (' + source + '), restarting with sink:', UXPLAY_SINKS[uxplaySinkIndex]);
            resetIosWindowCache();
            proc.kill();
            setTimeout(() => {
                uxplayRestarting = false;
                if (!uxplayProcess || uxplayProcess.killed) spawnUxplay(iosRecordingBase ?? undefined);
            }, 600);
        } else {
            console.log('[ios-mirror] all video sinks failed');
            mainWindow?.webContents.send('ios:mirror-error', { detail: 'No video renderer available (glimagesink, d3d11videosink, autovideosink all failed).' });
        }
    };
    const onStderr = (d: Buffer) => {
        const text = d.toString();
        iosLog(`[uxplay:err] ${text.trim()}`);
        if (/airplay server started|listening|running|waiting for connections|initialized/i.test(text)) {
            mainWindow?.webContents.send('ios:mirror-ready');
        }
        if (/client disconnected|disconnect/i.test(text)) {
            mainWindow?.webContents.send('ios:client-disconnected');
        }
        if (PIPELINE_ERROR_RE.test(text)) {
            handleSinkFallback('stderr');
        }
    };
    let stdoutBuffer = '';
    const onStdout = (d: Buffer) => {
        stdoutBuffer += d.toString();
        const lines = stdoutBuffer.split(/\r?\n/);
        stdoutBuffer = lines.pop() || '';
        for (const line of lines) {
            const text = line.trim();
            if (!text) continue;
            iosLog(`[uxplay:out] ${text}`);
            if (/server|started|listening|running/i.test(text)) {
                mainWindow?.webContents.send('ios:mirror-ready');
            }
            if (/raop_rtp_mirror starting mirroring|begin streaming|Accepted IPv4 client|Accepted IPv6 client/i.test(text)) {
                iosLog('client-connected: iPhone reached the RTSP listener');
                iosWindowSync.notifyClientConnected();
                mainWindow?.webContents.send('ios:client-connected');
            }
            if (/client disconnected|disconnect/i.test(text)) {
                mainWindow?.webContents.send('ios:client-disconnected');
            }
            if (PIPELINE_ERROR_RE.test(text)) {
                handleSinkFallback('stdout');
            }
        }
    };
    proc.stderr?.on('data', onStderr);
    proc.stdout?.on('data', onStdout);

    proc.on('error', (e: any) => {
        iosLog(`spawn-error: ${e.message}`);
        mainWindow?.webContents.send('ios:mirror-error', { detail: e.message });
    });
    proc.on('close', (code) => {
        iosLog(`uxplay exited code=${code} restarting=${uxplayRestarting}`);
        iosWindowSync.stop();
        if (!uxplayRestarting) {
            mainWindow?.webContents.send('ios:mirror-stopped', { code });
        }
        if (uxplayProcess === proc) uxplayProcess = null;
    });
}

ipcMain.handle('ios:mirror-start', async () => {
    iosLog('=== ios:mirror-start requested ===');
    if (isStartingUxplay) {
        return { success: false, reason: 'starting' };
    }
    if (uxplayProcess && !uxplayProcess.killed) {
        console.log('[ios-mirror] already running, killing existing process before restart');
        await killUxplayWithWait();
    }
    const uxplayPath = getUxplayPath();
    if (!fs.existsSync(uxplayPath)) {
        return { success: false, error: 'binary_missing' };
    }

    const nets = networkInterfaces();
    const hasNetwork = Object.values(nets).flat().some(
        (n: any) => n && n.family === 'IPv4' && !n.internal
    );
    if (!hasNetwork) {
        return { success: false, reason: 'no_network' };
    }
    const wifiIP = getWifiIP();

    // Ensure firewall rules exist before spawning UxPlay
    if (process.platform === 'win32') {
        const tcpExists = checkFirewallRule(`${AIRPLAY_RULE_NAME} TCP`);
        const udpExists = checkFirewallRule(`${AIRPLAY_RULE_NAME} UDP`);
        const mdnsExists = checkFirewallRule(`${AIRPLAY_RULE_NAME} mDNS`);
        if (!tcpExists || !udpExists || !mdnsExists) {
            iosLog('firewall rules missing at mirror-start, attempting to create...');
            const result = ensureFirewallRulesSync();
            if (!result.created) {
                iosLog('firewall rule creation FAILED - inbound AirPlay will be blocked');
                console.error('[firewall] failed to create rules, iOS mirroring may not work');
                return {
                    success: false,
                    error: 'firewall',
                    detail: 'Windows Firewall is blocking AirPlay ports (7000-7002) or mDNS (5353). Please run Mirra as Administrator once to auto-create firewall rules.'
                };
            }
        }
    }

    isStartingUxplay = true;
    try {
        uxplaySinkIndex = 0;
        spawnUxplay();
        mainWindow?.webContents.send('ios:mirror-started');
        setTimeout(() => {
            if (uxplayProcess && !uxplayProcess.killed) {
                mainWindow?.webContents.send('ios:mirror-instruction', {
                    msg: `On your iPhone: Control Center → Screen Mirroring → Mirra\nIP: ${wifiIP || 'unknown'}\nIf not visible: ensure PC and iPhone are on the same Wi-Fi network`
                });
            }
        }, 2000);
        return { success: true };
    } finally {
        isStartingUxplay = false;
    }
});

ipcMain.handle('ios:mirror-stop', async () => {
    iosLog('=== ios:mirror-stop requested ===');
    if (iosRecordingBase) {
        cleanupIosRecording();
    }
    killUxplay();
    return { success: true };
});

function removeRecordingFiles(base: string): void {
    const dir = path.dirname(base);
    const name = path.basename(base);
    try {
        for (const f of fs.readdirSync(dir)) {
            if (f.startsWith(name)) fs.rmSync(path.join(dir, f), { force: true });
        }
    } catch { /* best effort */ }
}

function cleanupIosRecording(): void {
    const base = iosRecordingBase;
    iosRecordingBase = null;
    if (base) removeRecordingFiles(base);
}

// iOS recording via uxplay's built-in -mp4 stream recorder. Output is written
// as "<base>.<n>.H264.mp4" (video) and "<base>.<n>.AAC.mp4" (audio).
ipcMain.handle('ios:record-start', async () => {
    if (!uxplayProcess || uxplayProcess.killed) {
        return { success: false, error: 'Start iOS mirroring first' };
    }
    if (iosRecordingBase) {
        return { success: false, error: 'Already recording' };
    }
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const base = path.join(app.getPath('temp'), `mirra_ios_rec_${ts}`);
    iosRecordingBase = base;
    console.log('[ios-mirror] starting recording:', base);
    killUxplay();
    spawnUxplay(base);
    return { success: true };
});

ipcMain.handle('ios:record-stop', async () => {
    const base = iosRecordingBase;
    iosRecordingBase = null;
    if (!base) {
        return { success: false, error: 'Not recording' };
    }
    console.log('[ios-mirror] stopping recording:', base);
    killUxplay();
    setTimeout(() => {
        if (!uxplayProcess || uxplayProcess.killed) spawnUxplay();
    }, 600);

    const dir = path.dirname(base);
    const name = path.basename(base);
    const files = fs.existsSync(dir)
        ? fs.readdirSync(dir).filter(f => f.startsWith(name)).sort()
        : [];
    const video = files.find(f => /\.H264\.mp4$/i.test(f)) || files[0];
    const srcPath = video ? path.join(dir, video) : null;
    if (!srcPath || !fs.existsSync(srcPath)) {
        return { success: false, error: 'No recording produced' };
    }

    const result = await dialog.showSaveDialog({
        title: 'Save iOS Recording',
        defaultPath: path.join(app.getPath('videos'), `mirra_ios_recording_${name.replace('mirra_ios_rec_', '')}.mp4`),
        filters: [{ name: 'MP4 Video', extensions: ['mp4'] }]
    });
    if (result.canceled || !result.filePath) {
        removeRecordingFiles(base);
        return { cancelled: true };
    }
    fs.copyFileSync(srcPath, result.filePath);
    removeRecordingFiles(base);
    return { success: true, filePath: result.filePath };
});

// Read back the iOS diagnostics log so the renderer (or the user) can
// inspect what happened during mirroring attempts.
ipcMain.handle('ios:get-logs', async () => {
    try {
        const logPath = getIosLogPath();
        if (!fs.existsSync(logPath)) return { success: true, path: logPath, content: '' };
        return { success: true, path: logPath, content: await fs.promises.readFile(logPath, 'utf8') };
    } catch (e: any) {
        return { success: false, error: e.message };
    }
});

// Screenshot popup window actions
ipcMain.handle('screenshot:get-data', () => {
    if (!pendingScreenshotPath || !pendingScreenshotBase64) {
        return { success: false };
    }
    return {
        success: true,
        tempPath: pendingScreenshotPath,
        base64: pendingScreenshotBase64,
    };
});

ipcMain.handle('screenshot:copy-clipboard', async () => {
    if (!pendingScreenshotPath) return;
    const img = nativeImage.createFromPath(pendingScreenshotPath);
    clipboard.writeImage(img);
    screenshotPopupWindow?.close();
    mainWindow?.webContents.send('toast', { msg: 'Copied to clipboard', type: 'success' });
});

ipcMain.handle('screenshot:save', async () => {
    if (!pendingScreenshotPath) return;
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const result = await dialog.showSaveDialog({
        title: 'Save Screenshot',
        defaultPath: path.join(app.getPath('pictures'), `mirra_screenshot_${ts}.png`),
        filters: [{ name: 'PNG Image', extensions: ['png'] }]
    });
    if (!result.canceled && result.filePath) {
        await fs.promises.copyFile(pendingScreenshotPath, result.filePath);
        shell.showItemInFolder(result.filePath);
    }
    screenshotPopupWindow?.close();
});

ipcMain.handle('screenshot:dismiss', () => {
    screenshotPopupWindow?.close();
});
ipcInitialized = true;
}
