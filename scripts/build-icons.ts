/**
 * Every app icon and splash from one source: public/slipnote-mark.svg on the
 * paper colour from lib/brand.ts. Run after a rebrand: `npm run icons`.
 * Writes the PWA icons, the Apple touch icon, and the Android and iOS
 * launcher icons and splashes when those projects exist.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { brand } from "../lib/brand";

const root = join(__dirname, "..");
const mark = readFileSync(join(root, "public/slipnote-mark.svg"));

/** The mark at `scale` of a `size` square, centred on paper (or transparent). */
async function icon(size: number, scale: number, background: string | null = brand.paper, w = size, h = size) {
  const inner = Math.round(Math.min(w, h) * scale);
  const glyph = await sharp(mark, { density: 72 * Math.ceil(inner / 256) * 2 }).resize(inner, inner).png().toBuffer();
  return sharp({
    create: { width: w, height: h, channels: 4, background: background ?? { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: glyph, gravity: "center" }])
    .png()
    .toBuffer();
}

const out = async (path: string, buf: Promise<Buffer>) => {
  writeFileSync(join(root, path), await buf);
  console.log("wrote", path);
};

function walk(dir: string, name: string, found: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, name, found);
    else if (f === name) found.push(p);
  }
  return found;
}

async function main() {
  // PWA. "any" icons keep a little margin; maskable ones keep the mark inside the 80% safe circle.
  await out("public/icon-192.png", icon(192, 0.8));
  await out("public/icon-512.png", icon(512, 0.8));
  await out("public/icon-maskable-192.png", icon(192, 0.6));
  await out("public/icon-maskable-512.png", icon(512, 0.6));
  await out("public/apple-touch-icon.png", icon(180, 0.7));

  // Android launcher: legacy square/round at 48dp, adaptive foreground at 108dp (mark inside the 66dp safe zone).
  const res = join(root, "android/app/src/main/res");
  if (existsSync(res)) {
    const dpi: Record<string, number> = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
    for (const [d, k] of Object.entries(dpi)) {
      await out(`android/app/src/main/res/mipmap-${d}/ic_launcher.png`, icon(48 * k, 0.7));
      await out(`android/app/src/main/res/mipmap-${d}/ic_launcher_round.png`, icon(48 * k, 0.6));
      await out(`android/app/src/main/res/mipmap-${d}/ic_launcher_foreground.png`, icon(108 * k, 0.42, null));
    }
    writeFileSync(
      join(res, "values/ic_launcher_background.xml"),
      `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${brand.paper}</color>\n</resources>\n`
    );
    for (const p of walk(res, "splash.png")) {
      const { width = 480, height = 800 } = await sharp(p).metadata();
      writeFileSync(p, await icon(Math.min(width, height), 0.3, brand.paper, width, height));
    }
    console.log("wrote android launcher icons and splashes");
  }

  const ios = join(root, "ios/App/App/Assets.xcassets");
  if (existsSync(ios)) {
    await out("ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png", icon(1024, 0.7));
    const splash = join(ios, "Splash.imageset");
    for (const p of readdirSync(splash).filter((f) => f.endsWith(".png")).map((f) => join(splash, f)))
      writeFileSync(p, await icon(2732, 0.2));
    console.log("wrote ios icon and splashes");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
