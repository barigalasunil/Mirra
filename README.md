<div align="center">

<img src="assets/brand/mirra-loader.svg" alt="Mirra" width="112" height="112" />

# Mirra

Android and iOS screen mirroring for Windows, with screenshot, recording and keep-awake buttons in a small floating toolbar.

[![Release](https://img.shields.io/github/v/release/barigalasunil/Mirra?label=release)](https://github.com/barigalasunil/Mirra/releases/latest)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)
[![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-lightgrey)](https://github.com/barigalasunil/Mirra/releases/latest)

[Website](https://barigalasunil.github.io/Mirra/) · [Download](#download) · [Android](#android-setup) · [iOS](#ios-setup) · [Toolbar](#the-toolbar) · [Build](#build-from-source) · [FAQ](#faq) · [Privacy](https://barigalasunil.github.io/Mirra/privacy.html)

<img src="assets/brand/social-preview.png" alt="Mirra toolbar in dark and light themes" width="820" />

</div>

---

## About

I test mobile apps. scrcpy mirrors an Android screen very well, but it has no buttons for screenshots, recording or keeping the screen awake, and the paid tools that do were more than I wanted for that. Mirra puts those controls in a narrow always-on-top toolbar next to the mirrored screen. It also mirrors iPhones, using AirPlay.

Android mirroring is [scrcpy](https://github.com/Genymobile/scrcpy). iOS mirroring is [UxPlay](https://github.com/FDH2/UxPlay), an open-source AirPlay receiver, so nothing is installed on the iPhone. There is no account, no ads and no network traffic beyond your own USB cable and Wi-Fi.

| | Android | iOS |
|:--|:--|:--|
| Mirroring | Yes, over USB | Yes, over AirPlay (Wi-Fi) |
| Touch and mouse control | Yes | No. AirPlay is view-only. |
| Screenshot (copy or save) | Yes, plus a quick-copy mode | Yes |
| Full-page scrolling screenshot | Yes | No |
| Screen recording (MP4) | Yes | No |
| Keep screen awake | Yes | No |
| Wireless | Not yet | Yes (AirPlay) |

---

## Download

Get the latest build from the [Releases page](https://github.com/barigalasunil/Mirra/releases/latest):

| File | What it is |
|------|------------|
| `Mirra-<version>-portable.exe` | Runs without installing |
| `Mirra-<version>-setup.exe` | Installer with Start Menu and Desktop shortcuts |

Both include Android and iOS support. They need Windows 10 or 11, 64-bit. Download from Releases, not from the Actions tab.

You can also [build it yourself](#build-from-source).

### Windows security warnings

Mirra is not code-signed yet, so Windows may object to the downloaded `.exe`.

| What you see | What to do |
|--------------|------------|
| SmartScreen: "Windows protected your PC" | Click **More info**, then **Run anyway**. |
| Smart App Control (some Windows 11 PCs) blocks it with no "Run anyway" | Build from source, or turn Smart App Control off in Windows Security under App & browser control. It cannot be turned back on without resetting Windows. |
| Antivirus flags a bundled tool | scrcpy, adb, UxPlay and pymobiledevice3 are open-source programs that some scanners dislike. Sources are linked under [Credits](#credits). |

Installers and package managers do not get around these checks, because Windows judges the programs that actually run. Code signing is the real fix and is planned.

---

## Android setup

1. On the phone, open **Settings > About phone** and tap **Build number** seven times.
2. Open **Settings > Developer options** and turn on **USB debugging**.
3. Connect the phone with a USB cable and tap **Allow** on the debugging prompt.
4. Open Mirra, pick your device and press the play button.

The phone appears in its own window beside the toolbar, and your mouse works as touch input. Wireless Android mirroring is not available yet, so use a cable for now.

Video tutorial: [Android setup](https://youtube.com/shorts/H4BXdJYdOlg)

<!-- iOS tutorial: add the link here once the video is up
Video tutorial: [iOS setup](https://youtube.com/watch?v=VIDEO_ID)
-->

---

## iOS setup

iOS mirroring goes over Wi-Fi with AirPlay and is view-only.

You need:
- The iPhone and the PC on the same Wi-Fi network.
- For device detection and screenshots only: a USB cable, and either **Apple Devices** (Microsoft Store) or **iTunes** on the PC for Apple's USB driver. Tap **Trust** on the iPhone the first time.

Steps:
1. Open Mirra, select your iPhone and press the play button.
2. If Windows asks about network access, click **Allow**.
3. On the iPhone, open **Control Center**, tap **Screen Mirroring** and choose **Mirra Cast**.
4. The iPhone screen appears in a window on the PC.

<details>
<summary>Troubleshooting</summary>

| Problem | Try this |
|---------|----------|
| "Mirra Cast" is not in the list | Check both devices are on the same Wi-Fi, then turn Wi-Fi off and on on the iPhone. Some routers keep 2.4 GHz and 5 GHz clients apart. |
| Mirroring works but the iPhone is not detected | Detection uses USB. Install Apple Devices or iTunes, replug the cable, unlock the phone and tap Trust. |
| The mirror window is black | Stop mirroring in Mirra, start again, then pick Mirra Cast on the iPhone again. |
| Nothing ever shows up | Check that Windows Firewall is not blocking Mirra. Trying the iPhone's personal hotspot rules out router settings. |

</details>

---

## The toolbar

Hover any icon for its name.

| Control | What it does |
|---------|--------------|
| Play / stop | Start or stop mirroring. A timer shows under it while running. |
| Camera | Screenshot, with a popup to copy or save |
| Lightning | Quick mode: skip the popup and copy straight to the clipboard |
| Scan lines | Full-page screenshot: scrolls the screen and stitches it (Android) |
| Circle | Record the screen to MP4 (Android) |
| Lightbulb | Keep the phone screen awake while it is connected (Android) |
| Pin | Keep the toolbar above other windows |
| Sun / moon | Switch between dark and light theme |
| X | Close Mirra |

Recording: press the circle, choose where to save the MP4 and recording starts. Press again to stop. Mirroring keeps running.

Full-page screenshots work well for chats, articles and settings pages. Screens with sticky headers or animations can show seams.

---

## Known limitations

- The first launch can take a few seconds before the icons respond.
- iOS is view-only and has no recording or full-page screenshot.
- Android needs a USB cable.
- The app is not code-signed.

## Roadmap

No dates, just what I want to do:

- Code signing, so Windows stops warning
- Wireless mirroring for Android
- Mirroring an Android phone and an iPhone at the same time
- Touch indicators in recordings
- Recording for iOS

---

## Build from source

You need Node.js 22 (LTS), npm, Git and Windows 10 or 11.

```bash
git clone https://github.com/barigalasunil/Mirra.git
cd Mirra
npm run install-app     # install dependencies
npm run dev             # run in development mode
npm run build           # build the portable and installer .exe
```

The build output is in `mirrordesk/release/combined/`. All commands run from the repo root and forward to `mirrordesk/`.

<details>
<summary>Repository layout</summary>

```
Mirra/
├── mirrordesk/            The app (Electron, React, TypeScript)
│   ├── src/main/          Main process: windows, adb, scrcpy, UxPlay, iOS tools
│   ├── src/renderer/      Toolbar UI
│   ├── scripts/           Icon build script
│   └── resources/         Bundled scrcpy, UxPlay, pymobiledevice3 and icons
├── assets/brand/          Logo, loader and social preview sources
├── docs/                  GitHub Pages site
├── app/, server/, doc/    Vendored scrcpy source (not used at runtime)
└── .github/workflows/     Release build
```

</details>

---

## FAQ

**Is it free?** Yes. Apache 2.0, no ads, no subscription.

**Does it need internet?** No. Mirroring stays on your USB cable and local network.

**Can I control an iPhone from the PC?** No. AirPlay is view-only.

**The iPhone shows in the app but mirroring does not start.** Detection and screenshots use USB, mirroring uses Wi-Fi. They are independent, so check the Wi-Fi steps in [iOS setup](#ios-setup).

**My Android phone is not detected.** Check that USB debugging is on, try another cable, and plug into the PC directly rather than a hub.

**Does recording capture audio?** Not yet. Recordings are video only.

**Windows blocks the app. Any way around it?** See [Windows security warnings](#windows-security-warnings).

---

## Credits

| Project | License | Used for |
|---------|---------|----------|
| [scrcpy](https://github.com/Genymobile/scrcpy) | Apache 2.0 | Android mirroring |
| [UxPlay](https://github.com/FDH2/UxPlay) | GPL 3.0 | iOS AirPlay receiver |
| [pymobiledevice3](https://github.com/doronz88/pymobiledevice3) | GPL 3.0 | iOS device detection and screenshots |
| [Electron](https://www.electronjs.org) | MIT | Desktop shell |
| [React](https://react.dev) and [Tailwind CSS](https://tailwindcss.com) | MIT | Interface |
| [Lucide](https://lucide.dev) | ISC | Icons |

UxPlay and pymobiledevice3 ship as separate executables, and their source is at the links above.

## Contributing

Pull requests are welcome. Please open an issue first for anything large. Bugs and ideas go in [issues](https://github.com/barigalasunil/Mirra/issues/new).

Made by [Sunil Barigala](https://github.com/barigalasunil). Licensed under [Apache 2.0](LICENSE). [Privacy policy](https://barigalasunil.github.io/Mirra/privacy.html).
