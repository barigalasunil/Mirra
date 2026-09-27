// Identity for the three build flavours.
//
// Each electron-builder config produces a separate product with its own
// appId, productName and icon. The running process has to work out which
// flavour it is so it can pick the matching icon and claim the matching
// AppUserModelID, otherwise a packaged "Mirra Android" would show the combined
// build's icon and register under the wrong taskbar identity.
//
// Kept free of Electron imports so tests can assert the table against the
// electron-builder configs.

export const ICON_FLAVORS = ['main', 'android', 'ios'] as const;
export type IconFlavor = (typeof ICON_FLAVORS)[number];

export interface FlavorConfig {
    /** Must match `appId` in the matching electron-builder config. */
    appId: string;
    /** Must match `productName` in the matching electron-builder config. */
    productName: string;
    /**
     * Icon file stem in resources/, matching what scripts/build-icons.js
     * emits: `icon`, `icon-android`, `icon-ios`.
     */
    iconBase: string;
    /** electron-builder config file for this flavour. */
    configFile: string;
}

export const FLAVOR_CONFIG: Record<IconFlavor, FlavorConfig> = {
    main: {
        appId: 'com.mirra.app',
        productName: 'Mirra',
        iconBase: 'icon',
        configFile: 'electron-builder.yml',
    },
    android: {
        appId: 'com.mirra.android',
        productName: 'Mirra Android',
        iconBase: 'icon-android',
        configFile: 'electron-builder.android.yml',
    },
    ios: {
        appId: 'com.mirra.ios',
        productName: 'Mirra iOS',
        iconBase: 'icon-ios',
        configFile: 'electron-builder.ios.yml',
    },
};

/**
 * Work out which flavour is running from the app name.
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
