// Crawlmates desktop app: the same game as the website, in its own window.
const { app, BrowserWindow, shell, session, Menu } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const GAME_DIR = path.join(__dirname, 'game');
const GAME_URL = pathToFileURL(path.join(GAME_DIR, 'index.html')).href;
const GAME_DIR_URL = pathToFileURL(GAME_DIR + path.sep).href;

// The game reaches these besides itself: its own site (for credits.json) and the marketplace.
// They are read from config.js, so changing the marketplace does not need a code change here.
function configHosts() {
  const hosts = new Set();
  try {
    const src = fs.readFileSync(path.join(GAME_DIR, 'config.js'), 'utf8');
    for (const m of src.matchAll(/['"]https:\/\/([^'"\/]+)['"]/g)) hosts.add(m[1]);
  } catch (e) {}
  hosts.add('*.peerjs.com');   // online co-op matchmaking and voice chat
  return [...hosts];
}
// A game page that draws player-made data should not fetch or run code from anywhere else.
// 'unsafe-inline' is needed because the whole game, its styles and its fonts are inline.
const CSP = () => [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  'connect-src ' + ["'self'", 'blob:', ...configHosts().map(h => 'https://' + h), ...configHosts().map(h => 'wss://' + h)].join(' '),
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'"
].join('; ');

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 640, minHeight: 400,
    backgroundColor: '#08060c', title: 'Crawlmates', show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, spellcheck: false }
  });
  Menu.setApplicationMenu(null);
  // links (Patreon, the README) open in the player's normal browser; only http and https,
  // so a link cannot reach a Windows protocol handler such as ms-msdt: or search-ms:
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => {
    if (url === GAME_URL || url.startsWith(GAME_DIR_URL)) return;   // the game's own files
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });
  // F11 toggles fullscreen, Ctrl+Shift+I opens developer tools for debugging
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    if (input.key.toLowerCase() === 'i' && input.control && input.shift) { win.webContents.toggleDevTools(); e.preventDefault(); }
  });
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(GAME_DIR, 'index.html'));
}

app.whenReady().then(() => {
  // voice chat needs the microphone; fullscreen and pointer lock are used by the game
  const allowed = ['media', 'fullscreen', 'pointerLock', 'clipboard-sanitized-write'];
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(allowed.includes(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => allowed.includes(perm));
  // send the page its content security policy (the rest of the window's protection works without it)
  const policy = CSP();
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    if (details.resourceType !== 'mainFrame') return cb({});
    cb({ responseHeaders: Object.assign({}, details.responseHeaders, { 'Content-Security-Policy': [policy] }) });
  });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => app.quit());
