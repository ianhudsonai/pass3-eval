import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseArgv, runCli } from '../src/cli.mjs';

test('CLI end-to-end: init -> run (--dry-run, --subset train|sealed|all) -> report', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pass3-eval-e2e-'));

  try {
    const out1 = [];
    const err1 = [];
    const initCode = await runCli(['init', dir, '--name', 'e2e-demo'], {
      stdout: (l) => out1.push(l),
      stderr: (l) => err1.push(l),
    });
    assert.equal(initCode, 0, err1.join('\n'));
    assert.ok(existsSync(join(dir, 'pass3.config.json')));
    assert.ok(existsSync(join(dir, 'checks.json')));
    assert.ok(existsSync(join(dir, 'sealed.txt')));
    assert.ok(existsSync(join(dir, 'rubric.md')));
    assert.ok(existsSync(join(dir, 'baseline.txt')));
    assert.ok(existsSync(join(dir, 'candidate.txt')));

    // Full dry-run (all cases: 3 train + 1 sealed)
    const ledgerPath = join(dir, 'out-all.json');
    const out2 = [];
    const err2 = [];
    const runCode = await runCli(
      [
        'run',
        '--config',
        join(dir, 'pass3.config.json'),
        '--runs',
        '3',
        '--concurrency',
        '4',
        '--subset',
        'all',
        '--dry-run',
        '--out',
        ledgerPath,
      ],
      {
        stdout: (l) => out2.push(l),
        stderr: (l) => err2.push(l),
      }
    );
    assert.equal(runCode, 0, err2.join('\n'));
    assert.ok(existsSync(ledgerPath));

    const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8'));
    assert.equal(ledger.schemaVersion, '1.0.0');
    assert.equal(ledger.dryRun, true);
    assert.equal(ledger.cases.length, 4);
    assert.equal(ledger.summary.train.candidate.casesPassed, 3);
    assert.equal(ledger.summary.train.candidate.casesTotal, 3);
    assert.equal(ledger.summary.sealed.candidate.casesPassed, 1);
    assert.equal(ledger.summary.sealed.candidate.casesTotal, 1);
    assert.equal(ledger.summary.ratchet.verdict, 'KEEP');
    assert.equal(ledger.summary.overfit.warning, false);

    // Subset=sealed only
    const sealedPath = join(dir, 'out-sealed.json');
    const sealedCode = await runCli(
      [
        'run',
        '--config',
        join(dir, 'pass3.config.json'),
        '--adapter',
        'mock',
        '--subset',
        'sealed',
        '--out',
        sealedPath,
      ],
      { stdout: () => {}, stderr: () => {} }
    );
    assert.equal(sealedCode, 0);
    const sealedLedger = JSON.parse(readFileSync(sealedPath, 'utf8'));
    assert.equal(sealedLedger.cases.length, 1);
    assert.equal(sealedLedger.cases[0].subset, 'sealed');

    // Generate standalone HTML report
    const htmlPath = join(dir, 'report.html');
    const out3 = [];
    const err3 = [];
    const reportCode = await runCli(['report', ledgerPath, '--out', htmlPath], {
      stdout: (l) => out3.push(l),
      stderr: (l) => err3.push(l),
    });
    assert.equal(reportCode, 0, err3.join('\n'));
    assert.ok(existsSync(htmlPath));
    const html = readFileSync(htmlPath, 'utf8');
    assert.match(html, /e2e-demo/);
    assert.match(html, /RATCHET: KEEP/);

    // Generate GitHub Actions Markdown summary via CLI
    const mdPath = join(dir, 'summary.md');
    const out4 = [];
    const err4 = [];
    const mdCode = await runCli(
      ['report', ledgerPath, '--format', 'markdown', '--out', mdPath],
      {
        stdout: (l) => out4.push(l),
        stderr: (l) => err4.push(l),
      }
    );
    assert.equal(mdCode, 0, err4.join('\n'));
    assert.ok(existsSync(mdPath));
    const md = readFileSync(mdPath, 'utf8');
    assert.match(md, /e2e-demo/);
    assert.match(md, /\*\*KEEP\*\*/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseArgv keeps boolean flags from swallowing following positional arguments', () => {
  const parsed1 = parseArgv(['init', '--force', 'my-suite']);
  assert.equal(parsed1.command, 'init');
  assert.deepEqual(parsed1.args, ['my-suite']);
  assert.equal(parsed1.flags.force, true);

  const parsed2 = parseArgv(['run', '--dry-run', '--fail-on-reject', '--format=markdown']);
  assert.equal(parsed2.command, 'run');
  assert.equal(parsed2.flags['dry-run'], true);
  assert.equal(parsed2.flags['fail-on-reject'], true);
  assert.equal(parsed2.flags.format, 'markdown');
});

test('CLI --fail-on-reject exits 0 on KEEP and exits 2 on REJECT (while keeping --json valid)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pass3-fail-on-reject-'));
  try {
    await runCli(['init', dir, '--name', 'gate-test'], { stdout: () => {}, stderr: () => {} });

    // KEEP => exit code 0
    const keepCode = await runCli(
      [
        'run',
        '--config',
        join(dir, 'pass3.config.json'),
        '--dry-run',
        '--fail-on-reject',
        '--out',
        join(dir, 'keep.json'),
      ],
      { stdout: () => {}, stderr: () => {} }
    );
    assert.equal(keepCode, 0);

    // Inject identical regressive mock fixtures so baseline == candidate => REJECT (no lift)
    const cfgPath = join(dir, 'pass3.config.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    const sameBadOutput = '🚀 Game-changing update! #AI';
    writeFileSync(
      join(dir, 'reject-fixtures.json'),
      JSON.stringify({
        cases: {
          '01-cache-latency': { baseline: [sameBadOutput], candidate: [sameBadOutput] },
          '02-offline-sync': { baseline: [sameBadOutput], candidate: [sameBadOutput] },
          '03-parser-crash': { baseline: [sameBadOutput], candidate: [sameBadOutput] },
          '04-sealed-migration': { baseline: [sameBadOutput], candidate: [sameBadOutput] },
        },
      }),
      'utf8'
    );
    cfg.mockFixturesFile = 'reject-fixtures.json';
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');

    const jsonOut = [];
    const errOut = [];
    const rejectCode = await runCli(
      [
        'run',
        '--config',
        cfgPath,
        '--dry-run',
        '--json',
        '--fail-on-reject',
        '--out',
        join(dir, 'reject.json'),
      ],
      {
        stdout: (l) => jsonOut.push(l),
        stderr: (l) => errOut.push(l),
      }
    );
    assert.equal(rejectCode, 2);
    const parsedJson = JSON.parse(jsonOut.join('\n'));
    assert.equal(parsedJson.summary.ratchet.verdict, 'REJECT');
    assert.match(errOut.join('\n'), /CI gate failed \(--fail-on-reject\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI --fail-on-reject exits 2 when sealed.txt anti-overfit gate fails even if train is KEEP', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pass3-overfit-exit-'));
  try {
    await runCli(['init', dir, '--name', 'overfit-gate'], { stdout: () => {}, stderr: () => {} });
    const cfgPath = join(dir, 'pass3.config.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));

    const goodOutput = [
      'Cache fix: concrete result first.',
      '',
      'Before the change, 140 real runs averaged 480ms. After isolating the key parser and keeping rollback intact, the exact same suite finished in 112ms across all 3 repeated trials.',
      '',
      'Trade-off: normalization adds 40ms setup overhead, which we kept because silent misses cost far more to debug.',
      '',
      'Which single check in your own workflow catches the nastiest silent failure?',
    ].join('\n');
    const badOutput = '🚀 Game-changing update! Leveraged cutting-edge ideas. #AI';

    writeFileSync(
      join(dir, 'overfit-fixtures.json'),
      JSON.stringify({
        cases: {
          '01-cache-latency': { baseline: [badOutput], candidate: [goodOutput] },
          '02-offline-sync': { baseline: [badOutput], candidate: [goodOutput] },
          '03-parser-crash': { baseline: [badOutput], candidate: [goodOutput] },
          '04-sealed-migration': { baseline: [badOutput], candidate: [badOutput] },
        },
      }),
      'utf8'
    );
    cfg.mockFixturesFile = 'overfit-fixtures.json';
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');

    const errOut = [];
    const code = await runCli(
      [
        'run',
        '--config',
        cfgPath,
        '--dry-run',
        '--fail-on-reject',
        '--out',
        join(dir, 'overfit.json'),
      ],
      { stdout: () => {}, stderr: (l) => errOut.push(l) }
    );
    assert.equal(code, 2);
    const ledger = JSON.parse(readFileSync(join(dir, 'overfit.json'), 'utf8'));
    assert.equal(ledger.summary.ratchet.verdict, 'KEEP');
    assert.equal(ledger.summary.overfit.warning, true);
    assert.match(errOut.join('\n'), /anti-overfit gate triggered/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI handles --version, --help, unknown commands, missing args, and bad --format cleanly', async () => {
  const vOut = [];
  assert.equal(await runCli(['--version'], { stdout: (l) => vOut.push(l), stderr: () => {} }), 0);
  assert.match(vOut[0], /^\d+\.\d+\.\d+$/);

  const hOut = [];
  assert.equal(await runCli(['--help'], { stdout: (l) => hOut.push(l), stderr: () => {} }), 0);
  assert.match(hOut.join('\n'), /--fail-on-reject/);
  assert.match(hOut.join('\n'), /--format html\|markdown/);

  const err1 = [];
  assert.equal(await runCli(['bogus'], { stdout: () => {}, stderr: (l) => err1.push(l) }), 1);
  assert.match(err1.join('\n'), /Unknown command/);

  const err2 = [];
  assert.equal(await runCli(['report'], { stdout: () => {}, stderr: (l) => err2.push(l) }), 1);
  assert.match(err2.join('\n'), /Missing <results\.json>/);

  const err3 = [];
  assert.equal(
    await runCli(
      ['report', 'examples/real-world-benchmarks/results.json', '--format', 'xml'],
      { stdout: () => {}, stderr: (l) => err3.push(l) }
    ),
    1
  );
  assert.match(err3.join('\n'), /Unsupported report format/);

  const err4 = [];
  assert.equal(
    await runCli(['run', '--config', '/nonexistent/pass3.config.json'], {
      stdout: () => {},
      stderr: (l) => err4.push(l),
    }),
    1
  );
  assert.match(err4.join('\n'), /Config file not found/);
});
