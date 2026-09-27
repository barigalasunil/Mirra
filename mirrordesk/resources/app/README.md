# resources/app

Drop the Mirra app icon here:

- `icon.ico` — multi-resolution (16/24/32/48/64/128/256). Required for correct
  Windows taskbar, title-bar and Alt+Tab rendering.
- `icon.png` — optional, only used as a fallback if `icon.ico` is absent.

This directory is the canonical location because `electron-builder.yml` copies
it verbatim into the packaged app via `extraResources` (`from: resources/app`,
`to: app`), landing at `<resourcesPath>/app/icon.ico`. electron-builder hard-fails
a build when a `from:` path does not exist, so using a dedicated directory means
the build works both before and after the icon is added.

`scrcpyWindow.ts` also injects this icon into the native `scrcpy.exe` and
`uxplay.exe` mirror windows with `WM_SETICON`, so those windows stop showing
their host executable's icon.

Note: `src/renderer/assets/hero.png` is a separate in-app image and unrelated.
