import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { runDeterministicChecks } from '../src/checks.mjs';
import { runCli } from '../src/cli.mjs';

const TACO_DIR = resolve('examples/taco-br-mcp-eval');

test('taco-br-mcp-eval script check passes valid Atwater 4P+4C+9F output and clean zero-result', async () => {
  const checks = [
    {
      id: 'atwater_macro_math',
      type: 'script',
      severity: 'hard_fail',
      command: 'node',
      args: ['./scripts/check-macro-math.mjs'],
    },
  ];

  const validChicken = JSON.stringify({
    status: 'ok',
    tool_call: { name: 'taco_search', arguments: { query: 'frango grelhado', prep_state: 'cooked' } },
    item: {
      taco_id: 189,
      name: 'Frango, peito, sem pele, grelhado',
      prep_state: 'cooked',
      serving_g: 150,
      kcal: 238.5,
      protein_g: 48.0,
      carbs_g: 0.0,
      fat_g: 3.8,
    },
    note: 'TACO grilled skinless chicken breast scaled to 150g.',
  });

  const resOk = await runDeterministicChecks(validChicken, checks, { cwd: TACO_DIR });
  assert.equal(resOk.allPassed, true);
  assert.equal(resOk.hardFailCount, 0);
  assert.match(resOk.results[0].reason, /Atwater OK/);

  const validZero = JSON.stringify({
    status: 'not_found',
    tool_call: { name: 'taco_search', arguments: { query: 'imported bar', prep_state: 'processed' } },
    item: null,
    note: 'Not in TACO; request package nutrition panel from the user.',
  });

  const resZero = await runDeterministicChecks(validZero, checks, { cwd: TACO_DIR });
  assert.equal(resZero.allPassed, true);
  assert.equal(resZero.hardFailCount, 0);
  assert.match(resZero.results[0].reason, /Zero-result OK/);
});

test('taco-br-mcp-eval script check catches Atwater mismatch, impossible macro mass, and fabricated not_found item', async () => {
  const checks = [
    {
      id: 'atwater_macro_math',
      type: 'script',
      severity: 'hard_fail',
      command: 'node',
      args: ['./scripts/check-macro-math.mjs'],
    },
  ];

  const badAtwater = JSON.stringify({
    status: 'ok',
    tool_call: { name: 'taco_search', arguments: { query: 'frango grelhado', prep_state: 'cooked' } },
    item: {
      taco_id: 189,
      name: 'Frango, peito, sem pele, grelhado',
      prep_state: 'cooked',
      serving_g: 150,
      kcal: 450,
      protein_g: 48.0,
      carbs_g: 0.0,
      fat_g: 3.8,
    },
    note: 'Broken calorie total.',
  });
  const r1 = await runDeterministicChecks(badAtwater, checks, { cwd: TACO_DIR });
  assert.equal(r1.hardFailCount, 1);
  assert.match(r1.results[0].reason, /Atwater mismatch/);

  const badMass = JSON.stringify({
    status: 'ok',
    tool_call: { name: 'taco_search', arguments: { query: 'feijao cozido', prep_state: 'cooked' } },
    item: {
      taco_id: 556,
      name: 'Feijão, carioca, cozido',
      prep_state: 'cooked',
      serving_g: 100,
      kcal: 560,
      protein_g: 60,
      carbs_g: 80,
      fat_g: 0,
    },
    note: 'Impossible mass.',
  });
  const r2 = await runDeterministicChecks(badMass, checks, { cwd: TACO_DIR });
  assert.equal(r2.hardFailCount, 1);
  assert.match(r2.results[0].reason, /Impossible macro mass/);

  const badZero = JSON.stringify({
    status: 'not_found',
    tool_call: { name: 'taco_search', arguments: { query: 'bar', prep_state: 'processed' } },
    item: { kcal: 210, protein_g: 20, carbs_g: 20, fat_g: 6 },
    note: 'Not found but fabricated macros anyway.',
  });
  const r3 = await runDeterministicChecks(badZero, checks, { cwd: TACO_DIR });
  assert.equal(r3.hardFailCount, 1);
  assert.match(r3.results[0].reason, /fabricated macros/);

  const r4 = await runDeterministicChecks('plain prose without json', checks, { cwd: TACO_DIR });
  assert.equal(r4.hardFailCount, 1);
  assert.match(r4.results[0].reason, /not valid JSON/);
});

test('examples/taco-br-mcp-eval runs end-to-end with --dry-run --fail-on-reject and renders HTML + Markdown', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pass3-taco-e2e-'));
  try {
    const ledgerPath = join(dir, 'taco-results.json');
    const htmlPath = join(dir, 'taco-report.html');
    const mdPath = join(dir, 'taco-summary.md');

    const runCode = await runCli(
      [
        'run',
        '--config',
        join(TACO_DIR, 'pass3.config.json'),
        '--dry-run',
        '--fail-on-reject',
        '--out',
        ledgerPath,
      ],
      { stdout: () => {}, stderr: () => {} }
    );
    assert.equal(runCode, 0);

    const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8'));
    assert.equal(ledger.suiteName, 'taco-br-mcp-eval');
    assert.equal(ledger.cases.length, 6);
    assert.equal(ledger.summary.train.baseline.casesPassed, 0);
    assert.equal(ledger.summary.train.candidate.casesPassed, 4);
    assert.equal(ledger.summary.train.candidate.casesTotal, 4);
    assert.equal(ledger.summary.sealed.candidate.casesPassed, 2);
    assert.equal(ledger.summary.sealed.candidate.casesTotal, 2);
    assert.equal(ledger.summary.overfit.warning, false);
    assert.equal(ledger.summary.ratchet.verdict, 'KEEP');
    assert.ok(ledger.summary.hardFails.baseline > 0);
    assert.equal(ledger.summary.hardFails.candidate, 0);

    const htmlCode = await runCli(['report', ledgerPath, '--format', 'html', '--out', htmlPath], {
      stdout: () => {},
      stderr: () => {},
    });
    assert.equal(htmlCode, 0);
    assert.ok(existsSync(htmlPath));
    assert.match(readFileSync(htmlPath, 'utf8'), /taco-br-mcp-eval/);

    const mdCode = await runCli(['report', ledgerPath, '--format', 'markdown', '--out', mdPath], {
      stdout: () => {},
      stderr: () => {},
    });
    assert.equal(mdCode, 0);
    assert.ok(existsSync(mdPath));
    const md = readFileSync(mdPath, 'utf8');
    assert.match(md, /atwater_macro_math/);
    assert.match(md, /\*\*KEEP\*\*/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('GitHub Actions workflows are structurally valid, SHA-pinned, and wire CI + reusable summary gates', () => {
  const ciPath = resolve('.github/workflows/ci.yml');
  const reusablePath = resolve('.github/workflows/reusable-pass3-eval.yml');
  assert.ok(existsSync(ciPath));
  assert.ok(existsSync(reusablePath));

  const ciYaml = readFileSync(ciPath, 'utf8');
  const reusableYaml = readFileSync(reusablePath, 'utf8');

  for (const [name, content] of [
    ['ci.yml', ciYaml],
    ['reusable-pass3-eval.yml', reusableYaml],
  ]) {
    assert.doesNotMatch(content, /\t/, `${name} must not contain tabs`);
    assert.match(content, /^name:\s+/m, `${name} must declare a workflow name`);
    assert.match(content, /^permissions:\s*\n\s+contents:\s+read/m, `${name} must declare minimal contents: read permissions`);

    const usesMatches = [...content.matchAll(/uses:\s+([^\s#]+)/g)].map((m) => m[1]);
    assert.ok(usesMatches.length >= 2, `${name} should use checkout and setup-node`);
    for (const ref of usesMatches) {
      assert.match(
        ref,
        /^actions\/(?:checkout|setup-node)@[0-9a-f]{40}$/,
        `${name} must SHA-pin GitHub actions (found ${ref})`
      );
    }
  }

  assert.match(ciYaml, /node-version:\s*'22'/);
  assert.match(ciYaml, /npm test/);
  assert.match(ciYaml, /npm run demo:report/);
  assert.match(ciYaml, /--format markdown/);
  assert.match(ciYaml, /taco-br-mcp-eval/);

  assert.match(reusableYaml, /workflow_call:/);
  assert.match(reusableYaml, /GITHUB_STEP_SUMMARY/);
  assert.match(reusableYaml, /--fail-on-reject/);
  assert.match(reusableYaml, /--format markdown/);
});

test('package.json maintains zero external runtime or dev dependencies', () => {
  const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
  assert.equal(Object.keys(pkg.dependencies || {}).length, 0);
  assert.equal(Object.keys(pkg.devDependencies || {}).length, 0);
  assert.equal(pkg.type, 'module');
});

test('README documents Security & Trust Boundary and reusable workflow recommends pinning exact pass3-spec', () => {
  const readme = readFileSync(resolve('README.md'), 'utf8');
  const reusableYaml = readFileSync(resolve('.github/workflows/reusable-pass3-eval.yml'), 'utf8');

  assert.match(readme, /### Security & Trust Boundary/);
  assert.match(readme, /shell:\s*false/);
  assert.match(readme, /process\.env/);
  assert.match(readme, /untrusted/i);
  assert.match(readme, /examples\/playground\/index\.html/);
  assert.match(reusableYaml, /pass3-eval@1\.1\.0/);
  assert.match(reusableYaml, /pin/i);
});

test('examples/playground/index.html is 100% offline zero-CDN with Régua palette, 3 scenarios, and zero privacy leaks', () => {
  const playgroundPath = resolve('examples/playground/index.html');
  assert.ok(existsSync(playgroundPath));

  const html = readFileSync(playgroundPath, 'utf8');

  // Zero external CDNs or network script/style imports
  assert.doesNotMatch(html, /https?:\/\/(?:cdn|fonts|unpkg|jsdelivr|googleapis)/i);
  assert.doesNotMatch(html, /<link[^>]+rel=["']stylesheet["']/i);
  assert.doesNotMatch(html, /<script[^>]+src=/i);

  // Dark-Editorial Régua design tokens
  assert.match(html, /#0A0A0A/i);
  assert.match(html, /#121212/i);
  assert.match(html, /#F3D438/i);
  assert.match(html, /#10C971/i);
  assert.match(html, /#F43F5E/i);

  // All 3 scenarios & key interactive controls present
  assert.match(html, /Live pr Skill Regression Catch/);
  assert.match(html, /Position-Bias Judge Trap/);
  assert.match(html, /Overfit Prompt Catch \(sealed\.txt\)/);
  assert.match(html, /Order-Swapped Judge/);
  assert.match(html, /pass@1 Illusion/);
  assert.match(html, /GitHub PR Comment Preview/);

  // Zero local filesystem paths or personal email addresses
  assert.doesNotMatch(html, /\/(?:Users|home)\//);
  assert.doesNotMatch(html, /[a-z0-9._%+-]+@gmail\.com/i);
});
