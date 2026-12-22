import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runCli } from '../src/cli.mjs';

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
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
