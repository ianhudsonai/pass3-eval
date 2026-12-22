import assert from 'node:assert/strict';
import test from 'node:test';
import { countLines, countWords, runDeterministicChecks } from '../src/checks.mjs';

test('countWords and countLines handle normal and empty text', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('one   two\nthree'), 3);
  assert.equal(countLines(''), 0);
  assert.equal(countLines('a\n\nb'), 3);
  assert.equal(countLines('a\n\nb', true), 2);
});

test('forbidden_regex and required_regex enforce patterns accurately', async () => {
  const checks = [
    {
      id: 'no_hype',
      type: 'forbidden_regex',
      severity: 'hard_fail',
      patterns: ['game-changing', '🚀'],
    },
    {
      id: 'has_metric',
      type: 'required_regex',
      severity: 'check',
      pattern: '\\d+ms',
    },
  ];

  const bad = await runDeterministicChecks('🚀 A game-changing update with no numbers', checks);
  assert.equal(bad.hardFailCount, 1);
  assert.equal(bad.allPassed, false);
  assert.equal(bad.results[0].pass, false);
  assert.equal(bad.results[1].pass, false);

  const good = await runDeterministicChecks('Latency dropped from 420ms to 95ms.', checks);
  assert.equal(good.hardFailCount, 0);
  assert.equal(good.allPassed, true);
});

test('word_count, char_count, and line_count enforce min/max bounds', async () => {
  const checks = [
    { id: 'words', type: 'word_count', severity: 'hard_fail', min: 3, max: 6 },
    { id: 'chars', type: 'char_count', severity: 'hard_fail', min: 10, max: 40 },
    { id: 'lines', type: 'line_count', severity: 'hard_fail', min: 2, max: 3 },
  ];

  const ok = await runDeterministicChecks('Line one\nLine two ok', checks);
  assert.equal(ok.hardFailCount, 0);
  assert.equal(ok.allPassed, true);

  const tooShort = await runDeterministicChecks('short', checks);
  assert.equal(tooShort.hardFailCount, 3);
  assert.equal(tooShort.allPassed, false);
});

test('script check passes on exit 0 and fails on non-zero exit with stdin content', async () => {
  const scriptCode = `
    let data = '';
    process.stdin.on('data', c => data += c);
    process.stdin.on('end', () => {
      if (data.includes('VERIFIED')) {
        console.log('ok');
        process.exit(0);
      }
      console.error('missing token');
      process.exit(2);
    });
  `;
  const checks = [
    {
      id: 'custom_script',
      type: 'script',
      severity: 'hard_fail',
      command: process.execPath,
      args: ['-e', scriptCode],
    },
  ];

  const passRes = await runDeterministicChecks('Build VERIFIED on main', checks, {
    caseId: '01',
    variant: 'candidate',
    trial: 1,
  });
  assert.equal(passRes.hardFailCount, 0);
  assert.equal(passRes.results[0].pass, true);

  const failRes = await runDeterministicChecks('Unchecked build', checks);
  assert.equal(failRes.hardFailCount, 1);
  assert.equal(failRes.results[0].pass, false);
  assert.match(failRes.results[0].reason, /exit 2/);
});
