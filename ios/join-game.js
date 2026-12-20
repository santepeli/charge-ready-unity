// Rebuilds assets/game.html from its parts, which are split so each stays under the browser upload limit.
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, 'assets'), parts = fs.readdirSync(dir).filter((f) => /^game\.part\d+$/.test(f)).sort();
if (parts.length) fs.writeFileSync(path.join(dir, 'game.html'), Buffer.concat(parts.map((f) => fs.readFileSync(path.join(dir, f)))));
