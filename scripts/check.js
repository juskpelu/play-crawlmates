#!/usr/bin/env node
// A quick check of the game without a browser. Run: node scripts/check.js
// It checks four things that have broken before:
//   1. the files the game needs are in the repository,
//   2. the script inside index.html still parses,
//   3. config.js has the marketplace values the game expects,
//   4. the moderator functions in supabase-setup.sql are closed to the game.
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const root = path.join(__dirname, '..');
let bad = 0;
const ok = m => console.log('ok   ' + m);
const fail = m => { console.error('FAIL ' + m); bad++; };
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

// 1. files
for (const f of ['index.html', 'config.js', 'peerjs.min.js', 'credits.json', 'manifest.webmanifest', 'sw.js', 'supabase-setup.sql']) {
  if (fs.existsSync(path.join(root, f))) ok(f + ' is here'); else fail(f + ' is missing');
}

// 2. the inline game script compiles
try {
  const html = read('index.html');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).sort((a, b) => b.length - a.length);
  if (!scripts.length || scripts[0].length < 10000) throw new Error('the inline game script was not found in index.html');
  const tmp = path.join(os.tmpdir(), 'crawlmates-check-' + process.pid + '.js');
  fs.writeFileSync(tmp, scripts[0]);
  const r = cp.spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' });
  fs.unlinkSync(tmp);
  if (r.status === 0) ok('the game script parses (about ' + Math.round(scripts[0].length / 1024) + ' KB)');
  else fail('the game script does not parse:\n' + (r.stderr || ''));
} catch (e) { fail('could not read the game script: ' + e.message); }

// 3. marketplace settings
try {
  const cfg = read('config.js');
  if (/supabaseUrl:\s*'https:\/\/[^']+'/.test(cfg) && /supabaseKey:\s*'[A-Za-z0-9._-]{20,}'/.test(cfg)) ok('config.js has the marketplace URL and key');
  else fail("config.js has no marketplace URL or key (the game still runs; skins cannot be shared)");
} catch (e) { fail('could not read config.js: ' + e.message); }

// 4. moderator tools stay closed to the game
try {
  const sql = read('supabase-setup.sql');
  for (const f of ['approve_skin(uuid)', 'reject_skin(uuid)', 'acct_set_password(text, text)', 'unban_account(text)']) {
    const line = 'revoke all on function public.' + f;
    if (sql.includes(line)) ok(f + ' is closed to the game'); else fail(f + ' is not revoked near its definition');
  }
} catch (e) { fail('could not read supabase-setup.sql: ' + e.message); }

if (bad) { console.error('\n' + bad + ' check(s) failed.'); process.exit(1); }
console.log('\nAll checks passed.');
