// Icon and taskbar identity table.
//
// There is only ONE shipped app package now: the combined build, produced by
// electron-builder.yml, which mirrors both Android and iOS. So the app-level
// identity (appId / productName) always resolves to 'main', and detectFlavor()
// always returns 'main' in practice.
//
// The three entries survive because they are ICON variants, not app packages:
// 'android' and 'ios' are still used at runtime to pick icon-android.ico for
// the scrcpy mirror window and icon-ios.ico for the UxPlay mirror window. That
// is independent of which app package was downloaded, and it must keep working
// -- see loadMirrorIcons() in scrcpyWindow.ts.
//
// Kept free of Electron imports so tests can assert the table against the
// electron-builder config.

export const ICON_FLAVORS = ['main', 'android', 'ios'] as const;
export type IconFlavor = (typeof ICON_FLAVORS)[number];

export interface FlavorConfig {
    /**
     * AppUserModelID. Only 'main' is reachable now that a single combined
     * package is built; the others are retained so a future split build would
     * not need to re-derive them.
     */
    appId: string;
    /** Must match the productName written into the packaged package.json. */
    productName: string;
    /**
     * Icon file stem in resources/, matching what scripts/build-icons.js
     * emits: `icon`, `icon-android`, `icon-ios`. Used for the main window and,
     * for the latter two, the scrcpy and UxPlay mirror windows.
     */
    iconBase: string;
}

export const FLAVOR_CONFIG: Record<IconFlavor, FlavorConfig> = {
    main: {
        appId: 'com.mirra.app',
        productName: 'Mirra',
        iconBase: 'icon',
    },
    android: {
        appId: 'com.mirra.android',
        productName: 'Mirra Android',
        iconBase: 'icon-android',
    },
    ios: {
        appId: 'com.mirra.ios',
        productName: 'Mirra iOS',
        iconBase: 'icon-ios',
    },
};

/** The single electron-builder config, and the only one that is built. */
export const BUILDER_CONFIG_FILE = 'electron-builder.yml';

/**
 * Work out which app flavour is running from the app name.
 *
 * Electron resolves `app.getName()` to productName when packaged and to the
 * package.json productName in development, so both paths land on a known name.
 * Matching is case- and whitespace-insensitive, and an unrecognised name falls
 * back to the combined build rather than failing to launch.
 */
export function detectFlavor(appName: string): IconFlavor {
    const normalized = appName.trim().toLowerCase().replace(/\s+/g, ' ');
    for (const flavor of ICON_FLAVORS) {
        if (FLAVOR_CONFIG[flavor].productName.toLowerCase() === normalized) return flavor;
    }
    return 'main';
}

export function appUserModelIdFor(flavor: IconFlavor): string {
    return FLAVOR_CONFIG[flavor].appId;
}
