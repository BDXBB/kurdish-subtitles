const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadContentSource() {
  return fs.readFileSync(path.join(__dirname, '..', 'src', 'content.js'), 'utf8');
}

function extractFindSubtitleIndexByTime(source) {
  const marker = 'function findSubtitleIndexByTime(list, time, hintIndex)';
  const start = source.indexOf(marker);
  assert.ok(start >= 0, 'content.js must define findSubtitleIndexByTime');
  const startTranslation = source.indexOf('async function startTranslation');
  assert.ok(startTranslation > start, 'findSubtitleIndexByTime must be defined before startTranslation');
  const callSite = source.indexOf('findSubtitleIndexByTime(subtitles, searchTime, lastIndex)');
  assert.ok(callSite > startTranslation, 'startTranslation must call findSubtitleIndexByTime');

  // Extract the function body by matching balanced braces from the declaration.
  let i = source.indexOf('{', start);
  assert.ok(i > start, 'function body missing');
  let depth = 0;
  let end = -1;
  for (; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  assert.ok(end > 0, 'could not extract findSubtitleIndexByTime from content.js');
  return source.slice(start, end);
}

function loadProductionFinder() {
  const source = loadContentSource();
  const fnSource = extractFindSubtitleIndexByTime(source);
  const sandbox = {};
  vm.runInNewContext(`${fnSource}; this.findSubtitleIndexByTime = findSubtitleIndexByTime;`, sandbox);
  assert.strictEqual(typeof sandbox.findSubtitleIndexByTime, 'function');
  return sandbox.findSubtitleIndexByTime;
}

function main() {
  const source = loadContentSource();
  assert.ok(
    /function findSubtitleIndexByTime\s*\(/.test(source),
    'Regression: findSubtitleIndexByTime was removed from content.js (v2.3.2 bug)',
  );
  assert.ok(
    source.includes('typeof findSubtitleIndexByTime !== \'function\''),
    'startTranslation must refuse to start the interval if the indexer is missing',
  );

  const findSubtitleIndexByTime = loadProductionFinder();
  const cues = [
    { id: 's0', start: 0, end: 1.5, text: 'one' },
    { id: 's1', start: 1.5, end: 3.0, text: 'two' },
    { id: 's2', start: 3.0, end: 5.0, text: 'three' },
  ];

  assert.strictEqual(findSubtitleIndexByTime(cues, 0.5, -1), 0);
  assert.strictEqual(findSubtitleIndexByTime(cues, 2.0, 0), 1, 'hint walk forward');
  assert.strictEqual(findSubtitleIndexByTime(cues, 0.2, 2), 0, 'hint walk backward / seek');
  assert.strictEqual(findSubtitleIndexByTime(cues, 4.5, 1), 2, 'seek forward');
  assert.strictEqual(findSubtitleIndexByTime([], 1, -1), -1);
  assert.strictEqual(findSubtitleIndexByTime(cues, 9, -1), -1);

  // Timing integrity: indexer returns index only; cue start/end are untouched.
  const before = JSON.stringify(cues);
  findSubtitleIndexByTime(cues, 2.5, 1);
  assert.strictEqual(JSON.stringify(cues), before);

  // Keep YouTube acquisition fixes intact.
  assert.ok(source.includes('InnerTube') && source.includes('isolated-world HTTP 400'));
  assert.ok(source.includes('shouldRequestYoutubeMachineTranslation'));
  assert.ok(!/youtubei\/v1\/player\?key/.test(source));

  console.log('findSubtitleIndexByTime regression tests passed');
}

main();
