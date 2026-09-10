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
    source.includes("typeof findSubtitleIndexByTime !== 'function'"),
    'startTranslation must refuse to start the interval if the indexer is missing',
  );
  assert.ok(
    source.includes('clearInterval(subtitleIntervalId)'),
    'subtitle interval lifecycle must clear previous timers',
  );

  const findSubtitleIndexByTime = loadProductionFinder();

  // Project convention (v2.3.1+): inclusive start and inclusive end (time >= start && time <= end).
  const cues = [
    { start: 1.2, end: 3.36, text: 'A' },
    { start: 5.0, end: 7.0, text: 'B' },
  ];

  const cases = [
    [0, -1, 'before first cue'],
    [1.19, -1, 'just before first cue'],
    [1.2, 0, 'at first cue start'],
    [2.0, 0, 'inside first cue'],
    [3.359, 0, 'near first cue end'],
    [3.36, 0, 'at first cue end (inclusive)'],
    [4.0, -1, 'gap between cues'],
    [5.0, 1, 'at second cue start'],
    [6.0, 1, 'inside second cue'],
    [7.0, 1, 'at second cue end (inclusive)'],
    [10, -1, 'after last cue'],
  ];

  for (const [time, expected, label] of cases) {
    assert.strictEqual(
      findSubtitleIndexByTime(cues, time, -1),
      expected,
      label + ' @ ' + time,
    );
  }

  assert.strictEqual(findSubtitleIndexByTime(cues, 6.0, 0), 1, 'seek forward with hint');
  assert.strictEqual(findSubtitleIndexByTime(cues, 2.0, 1), 0, 'seek backward with hint');
  assert.strictEqual(findSubtitleIndexByTime([], 1, -1), -1, 'empty list');
  assert.strictEqual(findSubtitleIndexByTime(null, 1, -1), -1, 'malformed list');

  const before = JSON.stringify(cues);
  findSubtitleIndexByTime(cues, 2.5, 0);
  assert.strictEqual(JSON.stringify(cues), before, 'indexer must not mutate cue timing/text');

  // Keep YouTube acquisition fixes intact in the same production file.
  assert.ok(source.includes('isolated-world HTTP 400'));
  assert.ok(source.includes('shouldRequestYoutubeMachineTranslation'));
  assert.ok(!/youtubei\/v1\/player\?key/.test(source));
  assert.ok(!/get_transcript\?key/.test(source));

  console.log('findSubtitleIndexByTime regression tests passed');
}

main();
