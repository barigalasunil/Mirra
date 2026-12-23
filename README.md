<div align="center">

<img src="assets/brand/mirra-loader.svg" alt="Mirra" width="128" height="128" />

# Mirra

### Mirror Android & iOS to your Windows PC.

Free and open source. A small floating toolbar for mirroring, screenshots and screen recording. No account, no ads, no subscription.

[![Release](https://img.shields.io/github/v/release/barigalasunil/Mirra?style=for-the-badge&label=Download&color=378ADD)](https://github.com/barigalasunil/Mirra/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/barigalasunil/Mirra/total?style=for-the-badge&color=3DDC84)](https://github.com/barigalasunil/Mirra/releases)
[![License](https://img.shields.io/badge/License-Apache%202.0-A78BFA?style=for-the-badge)](LICENSE)
[![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/barigalasunil/Mirra/releases/latest)

[Website](https://barigalasunil.github.io/Mirra/) · [Download](#-get-mirra) · [Android](#-android-setup) · [iOS](#-ios-setup) · [Toolbar](#-using-the-toolbar) · [Build](#-build-from-source) · [FAQ](#-faq)

<img src="assets/brand/social-preview.png" alt="Mirra mirroring an Android phone and an iPhone" width="860" />

</div>

---

## ✨ What is Mirra?

Mirra mirrors an **Android** or **iOS** device on your PC and keeps screenshots and recordings one click away. It runs as a compact, always-on-top toolbar beside the mirrored screen.

Android mirroring is powered by [scrcpy](https://github.com/Genymobile/scrcpy). iOS mirroring uses Apple's AirPlay protocol through [UxPlay](https://github.com/FDH2/UxPlay), so nothing needs installing on the iPhone.

| | 🤖 Android | 🍎 iOS |
|:--|:--:|:--:|
| Screen mirroring | ✅ USB | ✅ AirPlay (Wi-Fi) |
| Touch / mouse control | ✅ | ❌ View-only (AirPlay limitation) |
| Screenshot, copy or save | ✅ plus quick-copy mode | ✅ |
| Full-page (scrolling) screenshot | ✅ | ❌ |
| Screen recording (MP4) | ✅ | ❌ |
| Keep screen awake | ✅ | — |
| Wireless mirroring | 🔜 Coming soon | ✅ AirPlay |
| Always-on-top toolbar, dark/light theme | ✅ | ✅ |

---

## 🎬 Video tutorials

### Android: getting started

[![Android tutorial](https://img.youtube.com/vi/H4BXdJYdOlg/maxresdefault.jpg)](https://youtube.com/shorts/H4BXdJYdOlg)

### iOS: AirPlay mirroring

> 📺 **Tutorial coming soon.** The written walkthrough is in [iOS setup](#-ios-setup).

<!-- When the iOS video is ready, replace the quote above with:
[![iOS tutorial](https://img.youtube.com/vi/VIDEO_ID/maxresdefault.jpg)](https://youtube.com/watch?v=VIDEO_ID)
-->

---

## 📥 Get Mirra

Pick whichever route suits you.

### Option 1: Download the app

From the **[Releases page](https://github.com/barigalasunil/Mirra/releases/latest)**:

| File | Use it if you want |
|------|--------------------|
| `Mirra-<version>-portable.exe` | No installation, just double-click |
| `Mirra-<version>-setup.exe` | An installer with Start Menu and Desktop shortcuts |

Both include Android and iOS support. Requires Windows 10 or 11 (64-bit).

### Option 2: Build it yourself

See [Build from source](#-build-from-source). Nothing you build locally carries the "downloaded from the internet" mark, so Windows does not warn about it.

---

## 🛡 Windows security warnings

Mirra is **not code-signed yet**, so Windows may react to the downloaded `.exe`:

| What you see | What to do |
|--------------|------------|
| **SmartScreen** "Windows protected your PC" | Click **More info → Run anyway**. |
| **Smart App Control** (some Windows 11 PCs) blocks it with no "Run anyway" | Build from source, or turn Smart App Control off in *Windows Security → App & browser control → Smart App Control*. Turning it off is permanent until Windows is reset. |
| Antivirus flags the bundled tools | scrcpy, adb, UxPlay and pymobiledevice3 are open-source programs that get flagged by some scanners. Their sources are linked in [Credits](#-credits). |

Package managers and installers do not bypass these checks, because Windows judges the programs that actually run. Proper code signing is the real fix and is on the to-do list.

---

## 📱 Android setup

1. On the phone, open **Settings → About phone** and tap **Build number** 7 times.
2. Open **Settings → Developer options** and turn on **USB debugging**.
3. Connect the phone to your PC with a USB cable and tap **Allow** on the debugging prompt.
4. Open Mirra, pick your device, and click **Start Mirroring**.

The phone appears in its own window beside the toolbar, and your mouse acts as touch input.

> **Wireless mirroring for Android is coming soon.** For now, use a USB cable.

---

## 🍎 iOS setup

iOS mirroring goes over Wi-Fi with AirPlay. It is **view-only**, because AirPlay does not send touch input back to the phone.

**You need**
- iPhone and PC on the **same Wi-Fi network**
- For device detection and screenshots: a USB cable, plus **Apple Devices** (Microsoft Store) or **iTunes** on the PC for Apple's USB driver. Tap **Trust** on the iPhone the first time.

**Steps**
1. Open Mirra, select your iPhone, and click **Start Mirroring**.
2. If Windows asks about network access, click **Allow**.
3. On the iPhone open **Control Center → Screen Mirroring** and choose **Mirra Cast**.
4. The iPhone screen appears in a window on your PC.

<details>
<summary><b>Troubleshooting iOS</b></summary>

| Problem | Try this |
|---------|----------|
| "Mirra Cast" is not in the list | Confirm both devices are on the same Wi-Fi, then toggle Wi-Fi off and on on the iPhone. Some routers isolate 2.4 GHz and 5 GHz clients from each other. |
| Mirroring works but the iPhone is not detected | That is the USB side. Install Apple Devices or iTunes, replug the cable, unlock the phone and tap **Trust**. |
| The mirror window is black | Stop mirroring in Mirra, start it again, then reselect **Mirra Cast** on the iPhone. |
| Nothing ever shows up | Check that Windows Firewall is not blocking Mirra, and try the iPhone's personal hotspot to rule out router settings. |

</details>

---

## 🎛 Using the toolbar

The toolbar is a narrow strip of icons. Hover any icon for its name.

| Icon | What it does |
|------|--------------|
| Play / Stop | Start or stop mirroring |
| Camera | Screenshot with a popup to **Copy** or **Save** |
| Lightning | Quick-screenshot mode: skips the popup and copies straight to the clipboard |
| Full-page | Scrolls the screen and stitches a long screenshot (Android) |
| Record | Records the screen to MP4 (Android) |
| Sun | Keep the phone screen awake while connected |
| Pin | Keep the toolbar above other windows |
| Sun / Moon | Switch dark and light theme |
| X | Close Mirra |

**Recording:** click Record, choose where to save the MP4, and recording starts. Click again to stop. Mirroring keeps running throughout.

**Full-page screenshots** auto-scroll and stitch, so they suit chats, articles and settings pages. Apps with sticky headers or animations can leave visible seams.

---

## ⚠️ Known limitations

- The first launch can take a few seconds before the toolbar icons appear.
- iOS is view-only, and has no recording or full-page screenshot yet.
- Android needs a USB cable until wireless mirroring ships.
- The app is not code-signed (see [security warnings](#-windows-security-warnings)).

## 🗺 Roadmap

Ideas being considered, with no dates promised:

- Code signing, so Windows stops warning
- Wireless (Wi-Fi) mirroring for Android
- Mirroring an Android device and an iPhone at the same time
- Touch indicators in Android recordings
- Recording for iOS

---

## 🔨 Build from source

**Prerequisites:** Node.js 18 or newer, npm, Git, Windows 10/11.

```bash
git clone https://github.com/barigalasunil/Mirra.git
cd Mirra
npm run install-app     # install dependencies
npm run dev             # run in development mode
npm run build           # package the portable and installer .exe
```

Build output goes to `mirrordesk/release/combined/`. All commands run from the repo root; the root `package.json` forwards them to `mirrordesk/`.

<details>
<summary><b>Repository layout</b></summary>

```
Mirra/
├── mirrordesk/            The Mirra app (Electron + React + TypeScript)
│   ├── src/main/          Main process: windows, adb, scrcpy, UxPlay, iOS tools
│   ├── src/renderer/      Toolbar UI (with the animated splash in index.html)
│   ├── scripts/           Icon build script
│   └── resources/         Bundled scrcpy, UxPlay, pymobiledevice3 and icons
├── assets/brand/          Logo, animated loader, social preview sources
├── docs/                  GitHub Pages site (link preview page)
├── app/, server/, doc/    Vendored upstream scrcpy source (not used at runtime)
└── .github/workflows/     Release build (portable + installer)
```

</details>

---

## ❓ FAQ

**Is Mirra free?** Yes. Apache 2.0, no ads, no subscription.

**Does it need internet?** Not to mirror. Mirroring stays on your USB cable or local network.

**Can I control an iPhone from the PC?** No. AirPlay is view-only.

**Why does the iPhone show in the app but mirroring does not start?** Detection and screenshots use USB, while mirroring uses AirPlay over Wi-Fi. Both work independently, so check the Wi-Fi requirements above.

**My Android phone is not detected.** Make sure USB debugging is on, try another cable, and plug straight into the PC rather than a hub.

**Does recording capture audio?** Not yet. Recordings are video only.

**Windows blocks the app. Is there a way around it?** See [Windows security warnings](#-windows-security-warnings).

---

## 🙏 Credits

| Project | License | Used for |
|---------|---------|----------|
| [scrcpy](https://github.com/Genymobile/scrcpy) | Apache 2.0 | Android mirroring |
| [UxPlay](https://github.com/FDH2/UxPlay) | GPL 3.0 | iOS AirPlay receiver |
| [pymobiledevice3](https://github.com/doronz88/pymobiledevice3) | GPL 3.0 | iOS device detection and screenshots |
| [Electron](https://www.electronjs.org) | MIT | Desktop shell |
| [React](https://react.dev) and [Tailwind CSS](https://tailwindcss.com) | MIT | Interface |
| [Lucide](https://lucide.dev) | ISC | Icons |

UxPlay and pymobiledevice3 are bundled as separate executables; their source code is available at the links above.

## 🤝 Contributing

Pull requests are welcome; please open an issue first for larger changes. Found a bug? [Open an issue](https://github.com/barigalasunil/Mirra/issues/new). If Mirra is useful to you, a ⭐ helps others find it.

---

<div align="center">

<img src="assets/brand/mirra-mark.svg" width="36" alt="" />

Made by [Sunil Barigala](https://github.com/barigalasunil) · [Apache 2.0](LICENSE)

</div>
