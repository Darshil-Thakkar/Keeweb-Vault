const fs = require('fs');
const vault = fs.readFileSync('e:/keeweb/Frontend/public/vault.svg', 'base64');
const theme = fs.readFileSync('e:/keeweb/Frontend/public/theme.svg', 'base64');
fs.writeFileSync('e:/keeweb/Frontend/src/utils/svgData.js', `export const vaultSvgData = 'data:image/svg+xml;base64,${vault}';\nexport const themeSvgData = 'data:image/svg+xml;base64,${theme}';\n`);
