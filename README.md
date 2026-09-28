<div align="center">
<img src="mirrordesk/resources/icon.png" alt="Mirra" width="96" height="96" />

# Mirra

**Free, open-source Android & iOS screen mirroring for Windows**

Mirror your phone and get one-click screenshots, screen recording and device controls from a small floating toolbar.

[![Release](https://img.shields.io/github/v/release/barigalasunil/Mirra?style=for-the-badge&label=Download&color=blue)](https://github.com/barigalasunil/Mirra/releases/latest)
[![License](https://img.shields.io/badge/License-Apache%202.0-green?style=for-the-badge)](LICENSE)
[![Platform](https://img.shields.io/badge/Windows-10%20%7C%2011-lightgrey?style=for-the-badge&logo=windows)](https://github.com/barigalasunil/Mirra/releases/latest)

[Download](#-download) · [Android setup](#-android-setup) · [iOS setup](#-ios-setup) · [Tutorials](#-video-tutorials) · [Toolbar](#-using-the-toolbar) · [Build from source](#-build-from-source) · [FAQ](#-faq)

</div>

---

## What is Mirra?

Mirra is a lightweight Windows app that mirrors an **Android** or **iOS** device on your PC. It runs as a compact, always-on-top toolbar next to the mirrored screen, so screenshots and recordings are one click away. No account, no ads, no subscription.

Android mirroring is powered by [scrcpy](https://github.com/Genymobile/scrcpy). iOS mirroring uses Apple's AirPlay protocol through [UxPlay](https://github.com/FDH2/UxPlay), so nothing needs to be installed on the iPhone.

| | Android | iOS |
|:--|:--:|:--:|
| Screen mirroring | ✅ USB | ✅ AirPlay (Wi-Fi) |
| Touch / mouse control | ✅ | ❌ View-only (AirPlay limitation) |
| Screenshot, copy or save | ✅ plus quick-copy mode | ✅ |
| Full-page (scrolling) screenshot | ✅ | ❌ Not available |
| Screen recording (MP4) | ✅ | ❌ Not available |
| Keep screen awake | ✅ | — |
| Wireless mirroring | 🔜 Coming soon | ✅ AirPlay |
| Always-on-top toolbar, dark/light theme | ✅ | ✅ |

---

## 🎬 Video tutorials

### Android — getting started

[![Android tutorial](https://img.youtube.com/vi/H4BXdJYdOlg/maxresdefault.jpg)](https://youtube.com/shorts/H4BXdJYdOlg)

*▶ Mirra Android setup and screen mirroring.*

### iOS — AirPlay mirroring

> 📺 **Tutorial coming soon.** See [iOS setup](#-ios-setup) for the written walkthrough.

---

## 📥 Download

Get the latest build from the **[Releases page](https://github.com/barigalasunil/Mirra/releases/latest)**:

| File | Use it if you want |
|------|--------------------|
| `Mirra-<version>-portable.exe` | No installation, just double-click |
| `Mirra-<version>-setup.exe` | A normal installer with Start Menu and Desktop shortcuts |

Both contain Android and iOS support. Download from **Releases**, not from the Actions tab.

**Requirements:** Windows 10 or 11 (64-bit).

> Windows SmartScreen may warn about an unrecognised publisher because the app is not code-signed. Click **More info → Run anyway**. The full source is in this repo if you would rather build it yourself.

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
- For device detection and screenshots: a USB cable, plus **Apple Devices** (Microsoft Store) or **iTunes** installed on the PC for Apple's USB driver. Tap **Trust** on the iPhone the first time you connect.

**Steps**
1. Open Mirra, select your iPhone, and click **Start Mirroring**.
2. If Windows asks about network access, click **Allow**.
3. On the iPhone open **Control Center → Screen Mirroring** and choose **Mirra Cast**.
4. The iPhone screen appears in a window on your PC.

**Troubleshooting**

| Problem | Try this |
|---------|----------|
| "Mirra Cast" is not in the list | Confirm both devices are on the same Wi-Fi, then toggle Wi-Fi off and on on the iPhone. Some routers isolate 2.4 GHz and 5 GHz clients from each other. |
| Mirroring works but the iPhone is not detected | This is the USB side. Install Apple Devices or iTunes, replug the cable, unlock the phone and tap **Trust**. |
| The mirror window is black | Stop mirroring in Mirra, start it again, then reselect **Mirra Cast** on the iPhone. |
| Nothing ever shows up | Check that Windows Firewall is not blocking Mirra, and try the iPhone's personal hotspot to rule out router settings. |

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

**Recording:** click Record, choose where to save the MP4, and recording starts. Click again to stop and the file is saved. Mirroring keeps running throughout.

**Full-page screenshots** work by auto-scrolling and stitching, so they suit chats, articles and settings pages. Apps with sticky headers or animations can leave visible seams.

---

## ⚠️ Known limitations

- The first launch can take a few seconds before the toolbar icons appear.
- iOS is view-only, and has no recording or full-page screenshot yet.
- Android needs a USB cable until wireless mirroring ships.
- The app is not code-signed, so SmartScreen may show a warning.

## 🗺 Roadmap

Ideas being considered, with no dates promised:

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

The `scrcpy`, `UxPlay` and `pymobiledevice3` binaries Mirra needs are bundled under `mirrordesk/resources/`.

**Repository layout**

```
Mirra/
├── mirrordesk/            The Mirra app (Electron + React + TypeScript)
│   ├── src/main/          Main process: windows, adb, scrcpy, UxPlay, iOS tools
│   ├── src/renderer/      Toolbar UI
│   └── resources/         Bundled scrcpy, UxPlay, pymobiledevice3 and icons
├── app/, server/, doc/    Vendored upstream scrcpy source (not used at runtime)
└── .github/workflows/     Release build (portable + installer)
```

---

## ❓ FAQ

**Is Mirra free?** Yes. It is open source under Apache 2.0, with no ads or subscription.

**Does it need internet?** No. Mirroring stays on your USB cable or local network.

**Can I control an iPhone from the PC?** No. AirPlay is view-only.

**Why does the iPhone show in the app but mirroring does not start?** Detection and screenshots use USB, while mirroring uses AirPlay over Wi-Fi. Both can work independently, so check the Wi-Fi requirements above.

**My Android phone is not detected.** Make sure USB debugging is on, try another cable, and plug straight into the PC rather than a hub.

**Does recording capture audio?** Not yet. Recordings are video only.

---

## 🛡 Credits

Mirra is built on these open-source projects:

| Project | License | Used for |
|---------|---------|----------|
| [scrcpy](https://github.com/Genymobile/scrcpy) | Apache 2.0 | Android mirroring |
| [UxPlay](https://github.com/FDH2/UxPlay) | GPL 3.0 | iOS AirPlay receiver |
| [pymobiledevice3](https://github.com/doronz88/pymobiledevice3) | GPL 3.0 | iOS device detection and screenshots |
| [Electron](https://www.electronjs.org) | MIT | Desktop shell |
| [React](https://react.dev) and [Tailwind CSS](https://tailwindcss.com) | MIT | Interface |
| [Lucide](https://lucide.dev) | ISC | Icons |

UxPlay and pymobiledevice3 are bundled as separate executables, and their source code is available at the links above.

## 🤝 Contributing and support

Pull requests are welcome, and please open an issue first for larger changes. Found a bug or want a feature? [Open an issue](https://github.com/barigalasunil/Mirra/issues/new). If Mirra is useful to you, a ⭐ helps others find it.

---

<div align="center">

Made by [Sunil Barigala](https://github.com/barigalasunil) · [Apache 2.0](LICENSE)

</div>
