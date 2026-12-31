const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-zip-'));
try {
  const zip = path.join(dir, 'firefox.zip');
  execFileSync(process.execPath, [
    path.join(__dirname, '..', 'scripts', 'package-extension.js'),
    '--browser=firefox', `--outdir=${path.join(dir, 'build')}`, `--zip=${zip}`,
  ], { stdio: 'ignore' });
  // Entry names are stored as plain text in the archive.
  const bytes = fs.readFileSync(zip).toString('latin1');
  assert.ok(!bytes.includes('src\\'), 'stores reject zip entries written with backslashes');
  assert.ok(bytes.includes('src/content.js') && bytes.includes('manifest.json'));
  console.log('PASS package zip uses forward slashes');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
