import { useEffect, useState, useRef, type CSSProperties, type ReactNode } from 'react';
import { Play, Camera, Sun, Moon, Zap, ZapOff, ScanLine, CircleStop, CheckCircle2, Circle, Square, X, Pin, PinOff, Info, Lightbulb, LightbulbOff } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { AdbDevice, IosDevice, DeviceStatus } from '../shared/types';
function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}

type DeviceEntry =
    | { kind: 'android'; id: string; name: string; model: string }
    | { kind: 'ios'; id: string; name: string; productType: string; iosVersion: string };

const electron = (window as any).electronAPI;

// Categorized console logger so DevTools' console filter box becomes useful:
// typing e.g. "recording" in the filter shows only recording-related logs.
const debugLog = (category: string, msg: string, data?: any) => {
    console.log(`%c[${category}]`, 'color:#378ADD;font-weight:bold', msg, data ?? '');
};

const isScreenshotPopup = typeof window !== 'undefined' && window.location.hash === '#screenshot-popup';

function App() {
    const [selectedDevice, setSelectedDevice] = useState<DeviceEntry | null>(null);
    const [status, setStatus] = useState<DeviceStatus | null>(null);
    const [driversMissing, setDriversMissing] = useState(false);
    const driversBannerDismissedRef = useRef(false);
    const mirrorStartTime = useRef<number>(0);
    const [isMirroring, setIsMirroring] = useState(false);
    const [keepAwake, setKeepAwake] = useState(false);
    const [quickScreenshotMode, setQuickScreenshotMode] = useState(false);
    const [isCapturingShot, setIsCapturingShot] = useState(false);
    const [isTogglingRecord, setIsTogglingRecord] = useState(false);
    const [isCapturingLongShot, setIsCapturingLongShot] = useState(false);
    const [toasts, setToasts] = useState<{ id: string; msg: string; type: 'success' | 'error' | 'info'; action?: { label: string; onClick: () => void } }[]>([]);
    const [isStarting, setIsStarting] = useState(false);
    const [isRecording, setIsRecording] = useState(false);
    const [recordStartTime, setRecordStartTime] = useState(0);
    const [recordElapsed, setRecordElapsed] = useState(0);
    const [alwaysOnTop, setAlwaysOnTop] = useState(false);
    const [theme, setTheme] = useState<'dark' | 'light'>('dark');
    const [isIosMirroring, setIsIosMirroring] = useState(false);
    const [isStartingIos, setIsStartingIos] = useState(false);
    const [iosConnectionStatus, setIosConnectionStatus] = useState<'waiting' | 'connected' | 'disconnected' | null>(null);
    const [sessionSeconds, setSessionSeconds] = useState(0);

    const addToast = (msg: string, type: 'success' | 'error' | 'info' = 'success', action?: { label: string; onClick: () => void }, duration = 6000) => {
        const id = Math.random().toString(36).substring(7);
        setToasts(prev => [...prev, { id, msg, type, action }]);
        setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), duration);
    };

    useEffect(() => {
        initTheme();
        initAlwaysOnTop();
        initQuickScreenshot();
        pollDevices();
        const interval = setInterval(pollDevices, 3000);
        return () => clearInterval(interval);
    }, []);

    // Toasts pushed from main (e.g. quick-screenshot copied, popup copy actions)
    useEffect(() => {
        electron.onToast((data: { msg: string; type?: 'success' | 'error' | 'info' }) => {
            addToast(data.msg, data.type ?? 'success');
        });
        return () => electron.removeToast();
    }, []);

    useEffect(() => {
        let stoppedListener = (_data: { code: number }) => {
            const elapsed = Date.now() - mirrorStartTime.current;
            if (elapsed < 2000) {
                debugLog('mirror', 'ignoring early scrcpy exit, elapsed:', elapsed);
                return;
            }
            setIsMirroring(false);
            setIsRecording(false);
            setSessionSeconds(0);
            addToast('Mirror session ended', 'success');
        };
        electron.onScrcpyStopped(stoppedListener);

        let errorListener = (msg: string) => {
            addToast(msg, 'error');
            setIsMirroring(false);
            setSessionSeconds(0);
        };
        electron.onScrcpyError(errorListener);

        return () => {
            electron.removeScrcpyStopped();
            electron.removeScrcpyError();
        };
    }, []);

    useEffect(() => {
        if (!isMirroring && !isIosMirroring) return;
        const interval = setInterval(() => setSessionSeconds(s => s + 1), 1000);
        return () => clearInterval(interval);
    }, [isMirroring, isIosMirroring]);

    useEffect(() => {
        const savedListener = (filePath: string) => {
            const parts = filePath.split(/[\\/]/);
            addToast(`Saved: ${parts[parts.length - 1]}`, 'success');
        };
        electron.onRecordingSaved(savedListener);
        return () => electron.removeRecordingSaved();
    }, []);

    useEffect(() => {
        if (!isRecording) return;
        const interval = setInterval(() => {
            setRecordElapsed(Math.floor((Date.now() - recordStartTime) / 1000));
        }, 1000);
        return () => clearInterval(interval);
    }, [isRecording, recordStartTime]);

    useEffect(() => {
        if (!selectedDevice) {
            setStatus(null);
            return;
        }
        pollStatus();
        const interval = setInterval(pollStatus, 15000);
        return () => clearInterval(interval);
    }, [selectedDevice]);

    const initTheme = async () => {
        const storedTheme = await electron.storeGet('theme', 'dark');
        const saved = storedTheme === 'light' ? 'light' : 'dark';
        setTheme(saved);
        document.documentElement.classList.toggle('dark', saved === 'dark');
    };

    const initQuickScreenshot = async () => {
        const val = await electron.getQuickScreenshotMode();
        setQuickScreenshotMode(!!val);
    };

    const toggleQuickScreenshot = async () => {
        const next = !quickScreenshotMode;
        setQuickScreenshotMode(next);
        await electron.setQuickScreenshotMode(next);
        debugLog('ipc', 'quick screenshot mode:', next);
    };

    const initAlwaysOnTop = async () => {
        const val = await electron.getAlwaysOnTop();
        setAlwaysOnTop(!!val);
    };

    const toggleAlwaysOnTop = async () => {
        const newValue = !alwaysOnTop;
        setAlwaysOnTop(newValue);
        await electron.setAlwaysOnTop(newValue);
    };

    // Theme is owned by the main process (single source of truth); this
    // window just applies whatever value it broadcasts.
    useEffect(() => {
        electron.onThemeChanged((newTheme: string) => {
            const t = newTheme === 'light' ? 'light' : 'dark';
            setTheme(t);
            document.documentElement.classList.toggle('dark', t === 'dark');
        });
        return () => electron.removeThemeChanged();
    }, []);

    const handleThemeToggle = async () => {
        await electron.requestThemeToggle();
    };

    useEffect(() => {
        const startedListener = () => {
            setIsIosMirroring(true);
            setIosConnectionStatus('waiting');
        };
        electron.onIosMirrorStarted(startedListener);
        const stoppedListener = (code: number | null) => {
            setIsIosMirroring(false);
            setIosConnectionStatus(null);
            addToast('iOS mirroring stopped', 'success');
            debugLog('ios', 'uxplay exited, code', code);
        };
        electron.onIosMirrorStopped(stoppedListener);
        const errorListener = (detail: string) => {
            const bonjourRelated = /bonjour|mdns|dns-sd/i.test(detail);
            if (bonjourRelated) {
                addToast("iOS mirroring needs Apple's Bonjour service. Install iTunes or the Apple Devices app and try again.", 'error');
            } else {
                addToast(`iOS mirroring error: ${detail || 'unknown'}`, 'error');
            }
            setIsIosMirroring(false);
            setIosConnectionStatus(null);
        };
        electron.onIosMirrorError(errorListener);
        const instructionListener = (msg: string) => addToast(msg, 'info', undefined, 8000);
        electron.onIosMirrorInstruction(instructionListener);
        const readyListener = () => setIsIosMirroring(true);
        electron.onIosMirrorReady(readyListener);
        const clientConnectedListener = () => setIosConnectionStatus('connected');
        electron.onIosClientConnected(clientConnectedListener);
        const clientDisconnectedListener = () => setIosConnectionStatus('disconnected');
        electron.onIosClientDisconnected(clientDisconnectedListener);
        return () => {
            electron.removeIosMirrorStarted();
            electron.removeIosMirrorStopped();
            electron.removeIosMirrorError();
            electron.removeIosMirrorInstruction();
            electron.removeIosMirrorReady();
            electron.removeIosClientConnected();
            electron.removeIosClientDisconnected();
        };
    }, []);

    const pollDevices = async () => {
        const [androidResult, iosResult] = await Promise.allSettled([
            electron.adbDevices(),
            electron.iosDevices(),
        ]);
        const androidDevs: AdbDevice[] = androidResult.status === 'fulfilled' ? (androidResult.value ?? []) : [];
        const ios = iosResult.status === 'fulfilled' ? iosResult.value : null;
        console.log('[pollDevices] results:', { android: androidDevs.length, ios: ios?.devices?.length ?? 0 });
        setDriversMissing(!!ios?.driversMissing && !driversBannerDismissedRef.current);
        const all: DeviceEntry[] = [
            ...androidDevs.map((d: AdbDevice) => ({ kind: 'android' as const, id: d.id, name: d.model || d.id, model: d.model })),
            ...(ios?.devices ?? []).map((d: IosDevice) => ({ kind: 'ios' as const, id: d.udid, name: d.name, productType: d.productType, iosVersion: d.iosVersion })),
        ];
        if (all.length > 0) {
            setSelectedDevice(prev => prev && all.find(d => d.id === prev.id && d.kind === prev.kind) ? prev : all[0]);
        } else {
            setSelectedDevice(null);
        }
    };

    const pollStatus = async () => {
        if (!selectedDevice) return;
        if (selectedDevice.kind === 'ios') {
            setStatus(null);
            return;
        }
        const st = await electron.adbDeviceStatus(selectedDevice.id);
        setStatus(st);
    };

    const toggleMirror = async () => {
        console.log('[click] Start Mirror button clicked');
        if (!selectedDevice) {
            console.log('[click] early-return: selectedDevice is null');
            return;
        }
        if (isStarting) {
            console.log('[click] early-return: isStarting is true');
            return;
        }
        console.log(`[click] device=${selectedDevice.id} kind=${selectedDevice.kind} isMirroring=${isMirroring}`);

        if (selectedDevice.kind === 'ios') {
            if (isStartingIos) return;
            if (isIosMirroring) {
                await electron.iosMirrorStop();
            } else {
                setIsStartingIos(true);
                setIsIosMirroring(true);
                try {
                    const res = await electron.iosMirrorStart();
                    if (!res?.success) {
                        setIsIosMirroring(false);
                        if (res?.reason === 'no_network') {
                            addToast('Connect PC to Wi-Fi first — AirPlay requires Wi-Fi', 'error');
                        } else if (res?.error === 'binary_missing') {
                            addToast("iOS mirroring isn't set up on this computer. Install the UxPlay helper and try again.", 'error');
                        } else if (res?.error === 'firewall') {
                            addToast(res?.detail || 'Windows Firewall is blocking AirPlay. Run Mirra as Administrator once to fix this.', 'error', undefined, 12000);
                        } else if (res?.reason === 'already_running') {
                            setIsIosMirroring(true);
                        } else {
                            addToast('Failed to start iOS mirroring', 'error');
                        }
                    }
                } finally {
                    setIsStartingIos(false);
                }
            }
            return;
        }

        if (isMirroring) {
            if (isRecording) {
                await handleRecord();
            } else {
                await electron.scrcpyStop();
                setIsMirroring(false);
                setSessionSeconds(0);
            }
        } else {
            setSessionSeconds(0);
            mirrorStartTime.current = Date.now();
            setIsStarting(true);
            const res = await electron.scrcpyStart(selectedDevice.id);
            setIsStarting(false);
            if (res?.success || res?.reason === 'already_running') {
                setIsMirroring(true);
            } else {
                addToast(res?.message || 'Failed to start mirroring', 'error');
            }
        }
    };

    const handleKeepAwake = async () => {
        if (!selectedDevice || selectedDevice.kind !== 'android') return;
        const newState = !keepAwake;
        const success = await electron.adbKeepAwake(selectedDevice.id, newState);
        if (success) setKeepAwake(newState);
        else addToast("Failed to toggle Keep Awake", 'error');
    };

    const handleRecord = async () => {
        if (!selectedDevice) return;
        if (isTogglingRecord) return;
        try {
            setIsTogglingRecord(true);

            if (selectedDevice.kind === 'ios') {
                if (!isIosMirroring && !isRecording) return;
                if (!isRecording) {
                    const result = await electron.iosRecordStart();
                    if (result?.success) {
                        setIsRecording(true);
                        setRecordStartTime(Date.now());
                        addToast('iOS recording started', 'success');
                    } else {
                        addToast(result?.error || 'Failed to start iOS recording', 'error');
                    }
                } else {
                    const result = await electron.iosRecordStop();
                    setIsRecording(false);
                    if (result?.filePath) addToast('Recording saved', 'success');
                    else if (result?.cancelled) addToast('Recording discarded', 'success');
                    else addToast(result?.error || 'Failed to stop iOS recording', 'error');
                }
                return;
            }

            if (!isMirroring && !isRecording) return;

            if (!isRecording) {
                const result = await electron.recordStart(selectedDevice.id);
                if (result?.cancelled) return;
                setIsRecording(true);
                setRecordStartTime(Date.now());
                addToast('Recording started', 'success');
            } else {
                const result = await electron.recordStop(selectedDevice.id);
                setIsRecording(false);
                if (result?.filePath) addToast('Recording saved', 'success');
                else addToast('Recording discarded', 'success');
            }
        } finally {
            setIsTogglingRecord(false);
        }
    };

    const handleScreenshot = async () => {
        if (!selectedDevice) {
            debugLog('screenshot', 'no device selected');
            addToast('No device selected', 'error');
            return;
        }
        if (isCapturingShot) return;
        setIsCapturingShot(true);
        try {
            debugLog('screenshot', 'calling for device:', `${selectedDevice.kind} ${selectedDevice.id}`);
            if (selectedDevice.kind === 'ios') {
                const res = await electron.iosScreenshot(selectedDevice.id);
                if (res?.success) {
                    if (!res.quickMode) addToast('Screenshot captured', 'success');
                } else if (res?.reason === 'already_capturing') {
                    addToast('Screenshot already in progress', 'info');
                } else {
                    addToast(res?.error || 'iOS screenshot failed', 'error');
                }
                return;
            }
            const res = await electron.adbScreenshot(selectedDevice.id);
            if (res?.success) {
                if (!res.quickMode) addToast('Screenshot captured', 'success');
            } else if (res?.reason === 'already_capturing') {
                addToast('Screenshot already in progress', 'info');
            } else {
                addToast(res?.message || 'Screenshot failed', 'error');
            }
        } catch (e: any) {
            addToast(e.message, 'error');
        } finally {
            setIsCapturingShot(false);
        }
    };

    const handleLongScreenshot = async () => {
        if (!selectedDevice || selectedDevice.kind !== 'android') return;
        if (isCapturingLongShot) return;
        setIsCapturingLongShot(true);
        try {
            addToast('Capturing full page... this may take a few seconds', 'info');
            const result = await electron.longScreenshot(selectedDevice.id);
            if (result?.success) {
                debugLog('screenshot', 'long screenshot stitched:', result.tempPath);
                addToast('Full page screenshot captured', 'success');
            } else if (result?.reason === 'already_capturing') {
                addToast('Screenshot already in progress', 'info');
            } else {
                addToast(result?.error || 'Full page screenshot failed', 'error');
            }
        } catch (e: any) {
            addToast(e.message, 'error');
        } finally {
            setIsCapturingLongShot(false);
        }
    };

    const formatElapsed = (totalSeconds: number) => {
        const h = Math.floor(totalSeconds / 3600);
        const m = Math.floor((totalSeconds % 3600) / 60);
        const s = totalSeconds % 60;
        return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
    };

    // Expose live app state for inspection in DevTools console (dev builds only):
    // type __mirraDebug.getState() in the Console tab.
    useEffect(() => {
        if (import.meta.env.DEV) {
            (window as any).__mirraDebug = {
                getState: () => ({ isMirroring, isRecording, selectedDevice, theme })
            };
        }
    }, [isMirroring, isRecording, selectedDevice, theme]);

    const deviceName = selectedDevice?.name || '';
    const live = isMirroring || isIosMirroring;
    const shortTime = (t: number) => t >= 3600
        ? formatElapsed(t)
        : `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    const deviceTitle = !selectedDevice
        ? 'No device connected. Plug in an Android phone (USB debugging) or an iPhone.'
        : selectedDevice.kind === 'ios'
            ? `${deviceName} (iOS)`
            : `${deviceName} · ${status?.battery ?? 0}% · ${status?.isWifi ? 'Wi-Fi' : 'USB'}`;

    if (isScreenshotPopup) return <ScreenshotPopup />;

    return (
        <div
            className="h-screen w-full rounded-2xl overflow-hidden bg-gradient-to-b from-white to-slate-100 dark:from-[#171b26] dark:to-[#0e1117] border border-gray-200 dark:border-white/10 flex flex-col items-center pt-2.5 pb-2 gap-1.5 select-none cursor-move"
            style={{ WebkitAppRegion: 'drag', boxShadow: '0 8px 32px rgba(0,0,0,0.6), 0 0 0 0.5px rgba(255,255,255,0.08)' } as CSSProperties}
        >
            {/* Brand mark (also the drag handle) */}
            <MirraMark live={live} />

            {/* Device chip: platform colour + connection state */}
            <div
                title={deviceTitle}
                className={cn(
                    'w-[50px] h-[22px] rounded-full border flex items-center justify-center gap-1 text-[8px] font-semibold tracking-normal uppercase',
                    !selectedDevice && 'border-gray-200 bg-gray-100 text-gray-400 dark:border-white/10 dark:bg-white/5 dark:text-white/35',
                    selectedDevice?.kind === 'android' && 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300',
                    selectedDevice?.kind === 'ios' && 'border-violet-500/40 bg-violet-500/10 text-violet-600 dark:text-violet-300',
                )}
            >
                <span className={cn(
                    'w-1.5 h-1.5 rounded-full',
                    !selectedDevice && 'bg-gray-300 dark:bg-white/25',
                    selectedDevice?.kind === 'android' && 'bg-emerald-500',
                    selectedDevice?.kind === 'ios' && 'bg-violet-500',
                    live && 'animate-pulse',
                )} />
                {!selectedDevice ? 'None' : selectedDevice.kind === 'ios' ? 'iOS' : 'Android'}
            </div>

            {/* START / STOP MIRROR: primary action */}
            <IconButton
                onClick={toggleMirror}
                icon={live ? Square : Play}
                tooltip={
                    selectedDevice?.kind === 'ios'
                        ? (isIosMirroring ? `Stop iOS Mirror (${formatElapsed(sessionSeconds)})` : 'Start iOS Mirror')
                        : (isMirroring ? `Stop Mirroring (${formatElapsed(sessionSeconds)})` : 'Start Mirroring')
                }
                active={live}
                activeColor="red"
                disabled={!selectedDevice || isStarting || isStartingIos}
                variant="primary"
                size="lg"
            />

            {/* Session status under the primary button */}
            <div className="h-3 -mt-0.5 flex items-center justify-center text-[9px] font-mono tabular-nums leading-none text-gray-500 dark:text-white/50">
                {selectedDevice?.kind === 'ios' && isIosMirroring && iosConnectionStatus === 'waiting' && <span title="Choose “Mirra Cast” in the iPhone's Screen Mirroring list">Waiting…</span>}
                {selectedDevice?.kind === 'ios' && isIosMirroring && iosConnectionStatus === 'disconnected' && <span className="text-amber-500">Lost</span>}
                {live && !(selectedDevice?.kind === 'ios' && (iosConnectionStatus === 'waiting' || iosConnectionStatus === 'disconnected')) && <span>{shortTime(sessionSeconds)}</span>}
            </div>

            {/* CAPTURE group */}
            <Group label="Capture">
                <IconButton
                    onClick={handleScreenshot}
                    icon={Camera}
                    tooltip={isCapturingShot ? 'Capturing…' : 'Screenshot'}
                    disabled={!selectedDevice || isCapturingShot || isCapturingLongShot}
                    variant="ghost"
                />
                <IconButton
                    icon={quickScreenshotMode ? Zap : ZapOff}
                    tooltip={quickScreenshotMode
                        ? 'Quick Screenshot: ON (direct to clipboard)'
                        : 'Quick Screenshot: OFF (shows popup)'}
                    onClick={toggleQuickScreenshot}
                    active={quickScreenshotMode}
                    activeColor="blue"
                    variant="ghost"
                    size="sm"
                />
                <IconButton
                    icon={ScanLine}
                    tooltip="Full Page Screenshot (Android)"
                    onClick={handleLongScreenshot}
                    disabled={!isMirroring || selectedDevice?.kind !== 'android'}
                    variant="ghost"
                    size="sm"
                />
                <IconButton
                    onClick={handleRecord}
                    icon={isRecording ? CircleStop : Circle}
                    tooltip={isRecording ? `Stop Recording ${formatElapsed(recordElapsed)}` : 'Record'}
                    active={isRecording}
                    activeColor="red"
                    pulse={isRecording}
                    disabled={selectedDevice?.kind === 'ios' || (!isMirroring) || isTogglingRecord}
                    variant="ghost"
                />
                {isRecording && (
                    <span className="text-[9px] font-mono tabular-nums leading-none text-red-500 dark:text-red-400 -mt-0.5">{shortTime(recordElapsed)}</span>
                )}
            </Group>

            {/* DEVICE group */}
            <Group label="Device">
                <IconButton
                    onClick={handleKeepAwake}
                    icon={keepAwake ? Lightbulb : LightbulbOff}
                    tooltip={keepAwake ? 'Keep screen awake: ON' : 'Keep screen awake: OFF (stops the phone from sleeping)'}
                    active={keepAwake}
                    activeColor="amber"
                    disabled={!selectedDevice || selectedDevice.kind !== 'android'}
                    variant="ghost"
                />
            </Group>

            {/* Spacer: pushes bottom controls down */}
            <div className="flex-1" />

            {/* WINDOW controls */}
            <div className="w-[50px] rounded-2xl bg-black/[0.04] dark:bg-white/[0.04] border border-black/5 dark:border-white/5 flex flex-col items-center gap-0.5 py-1">
                <IconButton
                    onClick={toggleAlwaysOnTop}
                    icon={alwaysOnTop ? Pin : PinOff}
                    tooltip={alwaysOnTop ? 'Unpin from top' : 'Pin to top'}
                    active={alwaysOnTop}
                    activeColor="blue"
                    variant="ghost"
                    size="sm"
                />
                <IconButton
                    onClick={handleThemeToggle}
                    icon={theme === 'dark' ? Sun : Moon}
                    tooltip={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                    variant="ghost"
                    size="sm"
                />
                <IconButton
                    onClick={() => electron.closeWindow()}
                    icon={X}
                    tooltip="Close Mirra"
                    variant="ghost"
                    danger
                    size="sm"
                />
            </div>

            {/* MODALS & TOASTS */}
            {driversMissing && (
                <div className="fixed left-[72px] top-2 z-40 w-[280px] flex items-start flex-wrap gap-2 px-3 py-2.5 rounded-lg shadow-lg border border-blue-500/30 bg-blue-50 text-blue-900 dark:bg-blue-950/90 dark:text-blue-100 text-xs">
                    <span className="flex-1 min-w-0">No iOS devices found. Install the <span className="font-medium">Apple Devices</span> app from the Microsoft Store to enable iOS support.</span>
                    <button
                        onClick={() => electron.iosOpenStore()}
                        style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
                        className="shrink-0 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 whitespace-nowrap"
                    >
                        Open Microsoft Store
                    </button>
                    <button
                        onClick={() => {
                            driversBannerDismissedRef.current = true;
                            setDriversMissing(false);
                        }}
                        aria-label="Dismiss"
                        style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
                        className="shrink-0 text-blue-900/60 hover:text-blue-900 dark:text-blue-100/60 dark:hover:text-blue-100"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>
            )}

            <div className="fixed left-[72px] bottom-2 z-40 w-[260px] flex flex-col space-y-2">
                {toasts.map(toast => (
                    <div key={toast.id} className={cn(
                        "px-4 py-3 rounded-lg shadow-lg border text-sm flex items-center space-x-3 transition-opacity duration-300",
                        toast.type === 'success' ? 'bg-white dark:bg-[#1a1a1f] border-green-500/20 text-gray-800 dark:text-white/90'
                            : toast.type === 'info' ? 'bg-white dark:bg-[#1a1a1f] border-blue-500/30 text-gray-800 dark:text-white/90'
                            : 'bg-red-50 dark:bg-[#2a1215] border-red-500/30 text-red-700 dark:text-red-100'
                    )}>
                        {toast.type === 'success'
                            ? <CheckCircle2 className="w-4 h-4 text-green-500 shrink-0" />
                            : toast.type === 'info'
                                ? <Info className="w-4 h-4 text-blue-400 shrink-0" />
                                : <div className="w-4 h-4 shrink-0" />
                        }
                        <span className="whitespace-pre-line">{toast.msg}</span>
                        {toast.action && (
                            <button
                                onClick={() => toast.action!.onClick()}
                                style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
                                className={cn(
                                    "ml-1 px-2 py-1 rounded text-xs font-medium whitespace-nowrap",
                                    toast.type === 'success' ? "bg-blue-500 text-white hover:bg-blue-600" : "bg-black/10 hover:bg-black/20 dark:bg-white/20 dark:hover:bg-white/30"
                                )}
                            >
                                {toast.action.label}
                            </button>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
}

const ScreenshotPopup = () => {
    const [imgSrc, setImgSrc] = useState<string | null>(null);
    // Ref, not state: the fallback timer's closure would otherwise see a
    // stale null imgSrc forever (this effect never re-runs), so the
    // redundant get-data IPC fired on every screenshot even after a
    // successful push. Refs update synchronously and are immune to that.
    const hasReceivedPush = useRef(false);

    useEffect(() => {
        debugLog('screenshot', 'popup mounted, hash =', window.location.hash);
        // Listen for data pushed from main (fast path)
        electron.onScreenshotDataPush((data: { base64: string; tempPath: string }) => {
            hasReceivedPush.current = true;
            debugLog('screenshot', 'received push, base64 len =', data.base64.length);
            setImgSrc(`data:image/png;base64,${data.base64}`);
        });

        // Fallback: pull only if the push genuinely never arrived
        const fallbackTimer = setTimeout(async () => {
            if (hasReceivedPush.current) return;  // ref check, not state check
            debugLog('screenshot', 'fallback firing (no push within 500ms)');
            const res: any = await electron.screenshotGetData();
            debugLog('screenshot', 'fallback get-data result:', res?.success);
            if (res?.success) {
                setImgSrc(`data:image/png;base64,${res.base64}`);
            }
        }, 500);

        // Auto-dismiss after 10 seconds
        const dismissTimer = setTimeout(() => {
            electron.screenshotDismiss();
        }, 10000);

        // Escape key
        const keyHandler = (e: KeyboardEvent) => {
            if (e.key === 'Escape') electron.screenshotDismiss();
        };
        window.addEventListener('keydown', keyHandler);

        return () => {
            clearTimeout(fallbackTimer);
            clearTimeout(dismissTimer);
            window.removeEventListener('keydown', keyHandler);
        };
    }, []);

    return (
        <div
            style={{ WebkitAppRegion: 'drag', boxShadow: '0 12px 40px rgba(0,0,0,0.7)' } as CSSProperties}
            className="h-screen w-full rounded-2xl overflow-hidden bg-white/95 dark:bg-[#1a1a22]/95 backdrop-blur-sm border border-gray-200 dark:border-white/10 flex flex-col p-3"
        >
            <div className="flex items-center justify-between mb-2" style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}>
                <div className="flex items-center gap-2">
                    <Camera size={14} className="text-blue-400" />
                    <span className="text-[12px] text-gray-800 dark:text-white font-medium">Screenshot captured</span>
                </div>
                <button
                    onClick={() => electron.screenshotDismiss()}
                    style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
                    className="w-5 h-5 rounded flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 dark:text-white/40 dark:hover:text-white/80 dark:hover:bg-white/10"
                >
                    <X size={12} />
                </button>
            </div>
            {imgSrc ? (
                <div className="flex-1 rounded-lg overflow-hidden bg-gray-100 dark:bg-black/40 mb-2 flex items-center justify-center">
                    <img src={imgSrc} alt="Screenshot" className="max-h-full max-w-full object-contain" />
                </div>
            ) : (
                <div className="flex-1 rounded-lg bg-gray-100 dark:bg-white/5 mb-2 animate-pulse flex items-center justify-center">
                    <span className="text-gray-300 dark:text-white/20 text-xs">Loading...</span>
                </div>
            )}
            <div className="flex gap-2" style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}>
                <button
                    onClick={() => electron.screenshotCopyClipboard()}
                    style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
                    className="flex-1 py-1.5 rounded-lg bg-gray-100 border border-gray-200 text-[11px] text-gray-600 hover:bg-gray-200 dark:bg-white/10 dark:border-white/10 dark:text-white/70 dark:hover:bg-white/15 transition-all"
                >
                    Copy Image
                </button>
                <button
                    onClick={() => electron.screenshotSave()}
                    style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
                    className="flex-1 py-1.5 rounded-lg bg-blue-500 text-[11px] text-white font-medium hover:bg-blue-600 transition-all"
                >
                    Save As…
                </button>
            </div>
            <div className="mt-2 h-0.5 bg-gray-200 dark:bg-white/10 rounded-full overflow-hidden">
                <div className="h-full bg-blue-400/50 rounded-full animate-[shrink_10s_linear_forwards]" />
            </div>
        </div>
    );
};

interface IconButtonProps {
    icon: LucideIcon;
    tooltip: string;
    onClick?: () => void;
    active?: boolean;
    activeColor?: 'red' | 'amber' | 'blue' | 'green';
    disabled?: boolean;
    size?: 'sm' | 'md' | 'lg';
    /** primary: gradient hero button. ghost: sits inside a Group. solid: standalone. */
    variant?: 'primary' | 'ghost' | 'solid';
    pulse?: boolean;
    danger?: boolean;
}

const colorMap: Record<NonNullable<IconButtonProps['activeColor']>, string> = {
    red: 'bg-red-500/15 text-red-500 dark:text-red-400 border-red-500/40',
    amber: 'bg-amber-500/15 text-amber-500 dark:text-amber-400 border-amber-500/40',
    blue: 'bg-blue-500/15 text-blue-500 dark:text-blue-400 border-blue-500/40',
    green: 'bg-green-500/15 text-green-500 dark:text-green-400 border-green-500/40',
};

const sizeMap: Record<NonNullable<IconButtonProps['size']>, { btn: string; icon: number }> = {
    sm: { btn: 'w-8 h-8', icon: 15 },
    md: { btn: 'w-9 h-9', icon: 18 },
    lg: { btn: 'w-11 h-11', icon: 20 },
};

const IconButton = ({ icon: Icon, tooltip, onClick, active, activeColor = 'blue', disabled, size = 'md', variant = 'solid', pulse, danger }: IconButtonProps) => {
    let look: string;
    if (variant === 'primary') {
        look = active
            ? 'border-transparent bg-gradient-to-br from-red-400 to-red-600 text-white shadow-[0_6px_16px_rgba(239,68,68,0.45)]'
            : 'border-transparent bg-gradient-to-br from-[#5AA9F2] to-[#1E65B8] text-white shadow-[0_6px_16px_rgba(55,138,221,0.45)] hover:brightness-110';
    } else if (active) {
        look = colorMap[activeColor];
    } else if (variant === 'ghost') {
        look = danger
            ? 'border-transparent text-gray-500 hover:bg-red-500/15 hover:text-red-500 dark:text-white/50 dark:hover:text-red-400'
            : 'border-transparent text-gray-500 hover:bg-black/5 hover:text-gray-900 dark:text-white/55 dark:hover:bg-white/10 dark:hover:text-white';
    } else {
        look = 'border-gray-200 bg-gray-100 text-gray-500 hover:bg-gray-200 hover:text-gray-800 dark:border-white/10 dark:bg-white/5 dark:text-white/50 dark:hover:bg-white/10 dark:hover:text-white/80';
    }
    return (
        <button
            onClick={onClick}
            disabled={disabled}
            title={tooltip}
            aria-label={tooltip}
            style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
            className={cn(
                sizeMap[size].btn,
                'rounded-xl border flex items-center justify-center transition-all duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/70',
                look,
                pulse && 'animate-pulse',
                disabled ? 'opacity-30 cursor-not-allowed active:scale-100' : 'cursor-pointer',
            )}
        >
            <Icon size={sizeMap[size].icon} />
        </button>
    );
};

/** A small labelled card that visually groups related toolbar buttons. */
const Group = ({ label, children }: { label: string; children: ReactNode }) => (
    <div className="w-[50px] rounded-2xl bg-black/[0.04] dark:bg-white/[0.04] border border-black/5 dark:border-white/5 flex flex-col items-center gap-0.5 pt-1 pb-1.5">
        <span className="text-[8px] leading-none font-semibold tracking-[0.12em] uppercase text-gray-400 dark:text-white/30 mb-0.5">{label}</span>
        {children}
    </div>
);

/** Brand mark: replaces the old generic monitor icon. Pulses while mirroring. */
const MirraMark = ({ live }: { live: boolean }) => (
    <svg viewBox="0 0 256 256" width="34" height="34" aria-hidden="true" className="flex-shrink-0">
        <defs>
            <linearGradient id="mk-body" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#6FB4F5" /><stop offset=".55" stopColor="#378ADD" /><stop offset="1" stopColor="#1E5FB5" /></linearGradient>
            <linearGradient id="mk-ghost" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#A78BFA" /><stop offset="1" stopColor="#3DDC84" /></linearGradient>
        </defs>
        <g className={live ? 'animate-pulse' : undefined}>
            <rect x="140" y="34" width="86" height="188" rx="24" fill="none" stroke="url(#mk-ghost)" strokeWidth="9" strokeDasharray="3 14" strokeLinecap="round" />
        </g>
        <line x1="128" y1="22" x2="128" y2="234" stroke="#8AA4C8" strokeWidth="5" strokeLinecap="round" strokeDasharray="2 14" opacity=".6" />
        <rect x="30" y="34" width="86" height="188" rx="24" fill="url(#mk-body)" />
        <rect x="38" y="44" width="70" height="168" rx="17" fill="#fff" opacity=".18" />
        <path d="M67 108 L67 148 L97 128 Z" fill="#fff" stroke="#fff" strokeWidth="9" strokeLinejoin="round" />
    </svg>
);

export default App;
