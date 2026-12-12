// Copies the website files into desktop/game so the app always ships the current version of the game.
const fs = require('fs'), path = require('path');
const site = path.join(__dirname, '..'), out = path.join(__dirname, 'game');
// the app cannot work without these: a missing one would ship a blank window or a game with no marketplace
const required = ['index.html', 'config.js', 'peerjs.min.js', 'credits.json'];
// nice to have: the game falls back to its own drawing when one of these is missing
const optional = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'skin-template.png'];
const missing = required.filter(f => !fs.existsSync(path.join(site, f)));
if (missing.length) throw new Error('Cannot build the desktop app. These files are missing from the repository root: ' + missing.join(', '));
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
for (const f of [...required, ...optional]) {
  const src = path.join(site, f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(out, f));
  else console.warn('copy-game: optional file not found, skipping:', f);
}
console.log('copied the game into', out);
