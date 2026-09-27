// Builds the Windows icon set from the SVG sources in resources/.
//
//   resources/icon-main.svg        -> icon.ico        + icon.png
//   resources/icon-android.svg    -> icon-android.ico + icon-android.png
//   resources/icon-ios.svg        -> icon-ios.ico     + icon-ios.png
//
// The .ico files are consumed by three separate places, so all of them must be
// regenerated whenever an SVG changes:
//   - BrowserWindow.icon and the taskbar (main flavor)
//   - electron-builder's win.icon, which stamps the .exe/installer/shortcut
//   - LoadImageW + WM_SETICON on the scrcpy/UxPlay mirror windows
//
// Run with: npm run build:icons

const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const RESOURCES = path.join(__dirname, '..', 'resources');

// Raster sizes embedded in the .ico. Windows picks the closest match for the
// taskbar (32), title bar (16), Alt+Tab (32) and Explorer thumbnails (256).
const SIZES = [16, 32, 48, 64, 128, 256];

// Standalone PNG, used where an .ico is not accepted or not needed.
const PNG_SIZE = 256;

const ICONS = [
    { name: 'icon', svg: 'icon-main.svg' },
    { name: 'icon-android', svg: 'icon-android.svg' },
    { name: 'icon-ios', svg: 'icon-ios.svg' },
];

async function buildIcon({ name, svg }, pngToIco) {
    const svgPath = path.join(RESOURCES, svg);
    if (!fs.existsSync(svgPath)) {
        throw new Error(`missing SVG source: ${svgPath}`);
    }

    const pngBuffers = [];
    for (const size of SIZES) {
        // Rasterize once from the 1024x1024 viewBox, then downscale. Going
        // straight from SVG at each size would re-rasterize the vector data
        // and can shift thin strokes at small sizes.
        const buffer = await sharp(svgPath, { density: 384 })
            .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .png()
            .toBuffer();
        pngBuffers.push(buffer);
    }

    const icoPath = path.join(RESOURCES, `${name}.ico`);
    const pngPath = path.join(RESOURCES, `${name}.png`);

    fs.writeFileSync(icoPath, await pngToIco(pngBuffers));
    await sharp(svgPath, { density: 384 })
        .resize(PNG_SIZE, PNG_SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toFile(pngPath);

    console.log(
        `built ${path.relative(RESOURCES, icoPath)} (${SIZES.join('/')}, ` +
        `${fs.statSync(icoPath).size} bytes) and ${path.relative(RESOURCES, pngPath)}`
    );
}

async function main() {
    // png-to-ico v3 is ESM-only, so it has to be pulled in with import() rather
    // than require(). On Node 22+ require() of an ES module does not throw, but
    // it hands back a namespace object, so the callable lives on .default.
    const mod = await import('png-to-ico');
    const pngToIco = mod.default ?? mod;

    for (const icon of ICONS) {
        await buildIcon(icon, pngToIco);
    }
    console.log(`\ndone - ${ICONS.length} icon sets written to resources/`);
}

main().catch((err) => {
    console.error('build-icons failed:', err);
    process.exit(1);
});
