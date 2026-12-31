#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const VERSION = '2.4.0';

const INCLUDE = [
  'manifest.json',
  'popup.html',
  'popup.js',
  'src/background.js',
  'src/content.js',
  'src/injector.js',
  'src/platform/config.js',
  'src/platform/hmac.js',
  'src/platform/api.js',
  'src/platform/caption-flow.js',
  'src/platform/youtube-captions.js',
  'src/caption/yt_caption_fe.js',
  'src/caption/yt_caption_od.js',
  'src/caption/yt_caption.js',
  'src/caption/yt_timedtext.js',
  'src/caption/linkedin_cues.js',
  'src/icons/128.png',
];

function parseArgs(argv) {
  const out = { browser: 'chrome', outdir: null, zip: null, noZip: false, checksums: false };
  for (const arg of argv) {
    if (arg === '--no-zip') out.noZip = true;
    else if (arg === '--checksums') out.checksums = true;
    else if (arg.startsWith('--browser=')) out.browser = arg.slice(10);
    else if (arg.startsWith('--outdir=')) out.outdir = arg.slice(9);
    else if (arg.startsWith('--zip=')) out.zip = arg.slice(6);
  }
  return out;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyFile(srcRel, destAbs) {
  const src = path.join(ROOT, srcRel);
  ensureDir(path.dirname(destAbs));
  fs.copyFileSync(src, destAbs);
}

function writeManifest(browser, outdir) {
  let manifest;
  if (browser === 'firefox') {
    manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest-firefox.json'), 'utf8'));
  } else {
    manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  }
  if (manifest.version !== VERSION) {
    throw new Error(`Manifest version ${manifest.version} does not match package version ${VERSION}`);
  }
  fs.writeFileSync(path.join(outdir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
}

function buildBrowser(browser, outdir) {
  ensureDir(outdir);
  for (const rel of INCLUDE) {
    if (rel === 'manifest.json') continue;
    const src = path.join(ROOT, rel);
    if (!fs.existsSync(src)) {
      throw new Error('Missing required file: ' + rel);
    }
    copyFile(rel, path.join(outdir, rel));
  }
  writeManifest(browser, outdir);

  const forbidden = ['node_modules', '.git', 'tests', '.env', 'Preview'];
  for (const name of forbidden) {
    if (fs.existsSync(path.join(outdir, name))) {
      throw new Error('Package must not contain ' + name);
    }
  }
}

function zipDir(srcdir, zipPath) {
  ensureDir(path.dirname(zipPath));
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  const absZip = path.resolve(zipPath);
  if (process.platform === 'win32') {
    // Compress-Archive writes backslash entry names, which the stores reject.
    const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe');
    execFileSync(tar, ['-a', '-cf', absZip, ...fs.readdirSync(srcdir)], { cwd: srcdir, stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-r', '-q', absZip, '.'], { cwd: srcdir, stdio: 'inherit' });
  }
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function writeChecksums() {
  const packagesDir = path.join(ROOT, 'release', 'packages');
  ensureDir(packagesDir);
  const files = fs.readdirSync(packagesDir)
    .filter((f) => f.endsWith('.zip') && f.includes(`-v${VERSION}.zip`))
    .sort();
  const lines = files.map((f) => {
    const full = path.join(packagesDir, f);
    return `${sha256File(full)}  ${f}`;
  });
  const out = path.join(packagesDir, 'SHA256SUMS.txt');
  fs.writeFileSync(out, lines.join('\n') + (lines.length ? '\n' : ''));
  console.log('Wrote', out);
  for (const line of lines) console.log(line);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.checksums) {
    writeChecksums();
    return;
  }
  if (!args.outdir) {
    throw new Error('--outdir is required');
  }
  const outdir = path.resolve(ROOT, args.outdir);
  if (fs.existsSync(outdir)) {
    fs.rmSync(outdir, { recursive: true, force: true });
  }
  buildBrowser(args.browser, outdir);
  console.log(`Built ${args.browser} -> ${outdir}`);
  if (!args.noZip && args.zip) {
    zipDir(outdir, path.resolve(ROOT, args.zip));
    console.log('Zipped', args.zip);
  }
}

main();
