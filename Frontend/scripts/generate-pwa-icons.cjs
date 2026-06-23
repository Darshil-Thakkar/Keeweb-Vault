const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const OUTPUT_DIR = path.join(__dirname, '..', 'public', 'icons');
const SOURCE_SVG = path.join(__dirname, '..', 'public', 'weblogo.svg');

const BACKGROUND_COLOR = '#FFFFFF';
const LOGO_SCALE = 0.72;

const buildIcon = async (size) => {
  const svgBuffer = fs.readFileSync(SOURCE_SVG);
  const logoSize = Math.round(size * LOGO_SCALE);

  const base = sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: BACKGROUND_COLOR,
    }
  });

  const logo = await sharp(svgBuffer, { density: 512 })
    .resize(logoSize, logoSize, { fit: 'contain' })
    .png()
    .toBuffer();

  const outputPath = path.join(OUTPUT_DIR, `icon-${size}.png`);
  await base
    .composite([{ input: logo, gravity: 'center' }])
    .png()
    .toFile(outputPath);

  console.log(`Generated ${outputPath}`);
};

const run = async () => {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  await buildIcon(192);
  await buildIcon(512);
};

run().catch((error) => {
  console.error('Failed to generate PWA icons:', error);
  process.exitCode = 1;
});
