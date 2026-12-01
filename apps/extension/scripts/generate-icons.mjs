import sharp from "sharp";
import { fileURLToPath } from "url";
import path from "path";

const dir = path.dirname(fileURLToPath(import.meta.url));
const iconDir = path.join(dir, "..", "public", "icon");
const svgPath = path.join(iconDir, "icon.svg");

const sizes = [16, 32, 48, 128];

for (const size of sizes) {
  await sharp(svgPath)
    .resize(size, size)
    .png()
    .toFile(path.join(iconDir, `${size}.png`));
}
