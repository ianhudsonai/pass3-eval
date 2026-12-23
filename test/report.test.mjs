import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { evaluateRatchet } from '../src/ratchet.mjs';
import {
  escapeHtml,
  generateReportFile,
  renderHtmlReport,
  renderMarkdownReport,
} from '../src/report.mjs';

test('escapeHtml neutralizes XSS characters', () => {
  const escaped = escapeHtml('<script>alert("x&y")</script>\'');
  assert.equal(escaped, '&lt;script&gt;alert(&quot;x&amp;y&quot;)&lt;/script&gt;&#39;');
});

test('renderHtmlReport produces self-contained zero-CDN dark editorial HTML with KPIs, SVG bars, and drawers', () => {
  const ledger = {
    schemaVersion: '1.0.0',
    createdAt: '2026-12-22T18:00:00.000Z',
    suiteName: 'XSS <script>alert(1)</script> Suite',
    description: 'Verifies offline dark editorial rendering.',
    config: { runs: 3, baselineLabel: 'Base', candidateLabel: 'Cand' },
    models: {
      generation: { adapter: 'mock', model: 'mock-v1' },
      judge: { adapter: 'mock', model: 'mock-judge' },
    },
    summary: {
      train: {
        baseline: { casesPassed: 0, casesTotal: 1, trialsPassed: 1, trialsTotal: 3, passKRate: 0, pass1Rate: 0.333 },
        candidate: { casesPassed: 1, casesTotal: 1, trialsPassed: 3, trialsTotal: 3, passKRate: 1, pass1Rate: 1 },
      },
      sealed: {
        baseline: { casesPassed: 0, casesTotal: 1, trialsPassed: 0, trialsTotal: 3, passKRate: 0, pass1Rate: 0 },
        candidate: { casesPassed: 1, casesTotal: 1, trialsPassed: 3, trialsTotal: 3, passKRate: 1, pass1Rate: 1 },
      },
      swapAgreement: { agreed: 23, total: 24, disagreements: 1, rate: 23 / 24 },
      hardFails: { baseline: 4, candidate: 0, delta: -4 },
      overfit: { checked: true, warning: false, dropRate: 0, message: 'No drop' },
      ratchet: { verdict: 'KEEP', reason: 'Zero regressions and clear lift.', regressionCount: 0, regressions: [] },
    },
    checks: [
      {
        id: 'no_hype',
        label: 'No hype',
        kind: 'deterministic',
        severity: 'hard_fail',
        baselinePassed: 1,
        baselineTotal: 3,
        candidatePassed: 3,
        candidateTotal: 3,
        baselineRate: 1 / 3,
        candidateRate: 1,
        deltaPassed: 2,
        regressed: false,
      },
    ],
    cases: [
      {
        id: '01-case',
        title: 'Case 01',
        subset: 'train',
        input: 'Input text',
        baseline: {
          passK: false,
          trialsPassed: 1,
          trialsTotal: 3,
          trials: [
            { trial: 1, output: 'Base 1 <img onerror=alert(1)>', hardFailCount: 0, checksPassed: 1, checksTotal: 1, passed: true, deterministic: [], judge: {} },
            { trial: 2, output: 'Base 2', hardFailCount: 1, checksPassed: 0, checksTotal: 1, passed: false, deterministic: [], judge: {} },
            { trial: 3, output: 'Base 3', hardFailCount: 1, checksPassed: 0, checksTotal: 1, passed: false, deterministic: [], judge: {} },
          ],
        },
        candidate: {
          passK: true,
          trialsPassed: 3,
          trialsTotal: 3,
          trials: [
            { trial: 1, output: 'Cand 1', hardFailCount: 0, checksPassed: 1, checksTotal: 1, passed: true, deterministic: [], judge: {} },
            { trial: 2, output: 'Cand 2', hardFailCount: 0, checksPassed: 1, checksTotal: 1, passed: true, deterministic: [], judge: {} },
            { trial: 3, output: 'Cand 3', hardFailCount: 0, checksPassed: 1, checksTotal: 1, passed: true, deterministic: [], judge: {} },
          ],
        },
        swapMeta: [
          { trial: 1, agreed: 4, total: 4, disagreements: 0, rate: 1, pairwise: { passAWinner: 'candidate', passBWinner: 'candidate', resolvedWinner: 'candidate' } },
          { trial: 2, agreed: 3, total: 4, disagreements: 1, rate: 0.75, pairwise: { passAWinner: 'candidate', passBWinner: 'candidate', resolvedWinner: 'candidate' } },
          { trial: 3, agreed: 4, total: 4, disagreements: 0, rate: 1, pairwise: { passAWinner: 'candidate', passBWinner: 'candidate', resolvedWinner: 'candidate' } },
        ],
      },
    ],
  };

  const html = renderHtmlReport(ledger);

  // Zero external CDN references
  assert.doesNotMatch(html, /https?:\/\/(?:cdn|fonts|unpkg|jsdelivr)/i);
  assert.doesNotMatch(html, /<link[^>]+rel=["']stylesheet["']/i);
  assert.doesNotMatch(html, /<script[^>]+src=/i);

  // Dark editorial tokens present
  assert.match(html, /#0e0e0f/i);
  assert.match(html, /#EDEBE7/i);
  assert.match(html, /#F3D438/i);
  assert.match(html, /#5EDB82/i);
  assert.match(html, /#FF6B61/i);

  // XSS escaped
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<img onerror=alert\(1\)>/);

  // KPI strip, SVG bars, expandable drawer
  assert.match(html, /RATCHET: KEEP/);
  assert.match(html, /<svg class="bar-svg"/);
  assert.match(html, /<details class="case-drawer"/);
  assert.match(html, /Trial 3/);
});

test('examples/real-world-benchmarks/results.json is mathematically consistent with evaluateRatchet', () => {
  const resultsPath = resolve('examples/real-world-benchmarks/results.json');
  const ledger = JSON.parse(readFileSync(resultsPath, 'utf8'));
  const recomputed = evaluateRatchet({
    cases: ledger.cases,
    runsPerCase: ledger.config.runs,
  });

  assert.equal(ledger.summary.train.baseline.trialsPassed, 2);
  assert.equal(ledger.summary.train.baseline.trialsTotal, 9);
  assert.equal(ledger.summary.train.candidate.trialsPassed, 9);
  assert.equal(ledger.summary.train.candidate.trialsTotal, 9);
  assert.equal(ledger.summary.train.candidate.checksPassedTotal, 45);
  assert.equal(ledger.summary.train.candidate.checksPossibleTotal, 45);
  assert.equal(ledger.summary.sealed.candidate.trialsPassed, 3);
  assert.equal(ledger.summary.sealed.candidate.trialsTotal, 3);
  assert.equal(ledger.summary.ratchet.verdict, recomputed.ratchet.verdict);
  assert.equal(ledger.summary.hardFails.delta, recomputed.hardFails.delta);
  assert.equal(ledger.summary.swapAgreement.agreed, recomputed.swapAgreement.agreed);
  assert.equal(ledger.benchmarks.length, 4);
});

test('renderMarkdownReport renders compact GitHub PR summary with KPIs, check deltas, and case drawer', () => {
  const resultsPath = resolve('examples/real-world-benchmarks/results.json');
  const ledger = JSON.parse(readFileSync(resultsPath, 'utf8'));
  const md = renderMarkdownReport(ledger);

  assert.match(md, /^## pass3-eval · /m);
  assert.match(md, /\*\*KEEP\*\*/);
  assert.match(md, /\| \*\*Train `pass\^3`\*\* \|/);
  assert.match(md, /\| \*\*Sealed Holdout `pass\^3`\*\* \|/);
  assert.match(md, /\| \*\*Swap Agreement\*\* \|/);
  assert.match(md, /\| \*\*Hard Fails Delta\*\* \|/);
  assert.match(md, /### Check-by-Check Delta/);
  assert.match(md, /<details>/);
  assert.doesNotMatch(md, /https?:\/\/(?:img\.shields\.io|cdn|fonts|unpkg|jsdelivr)/i);
});

test('renderMarkdownReport surfaces explicit warnings on sealed >15% overfit drop and check regression', () => {
  const ledger = {
    schemaVersion: '1.0.0',
    suiteName: 'Pipe | Breaking\nSuite',
    config: { runs: 3 },
    models: {
      generation: { adapter: 'mock', model: 'mock-v1' },
      judge: { adapter: 'mock', model: 'mock-judge' },
    },
    summary: {
      train: {
        baseline: { casesPassed: 1, casesTotal: 3, trialsPassed: 4, trialsTotal: 9, passKRate: 1 / 3, pass1Rate: 4 / 9, hardFailsTotal: 2 },
        candidate: { casesPassed: 3, casesTotal: 3, trialsPassed: 9, trialsTotal: 9, passKRate: 1, pass1Rate: 1, hardFailsTotal: 0 },
      },
      sealed: {
        baseline: { casesPassed: 1, casesTotal: 2, trialsPassed: 3, trialsTotal: 6, passKRate: 0.5, pass1Rate: 0.5, hardFailsTotal: 0 },
        candidate: { casesPassed: 1, casesTotal: 2, trialsPassed: 4, trialsTotal: 6, passKRate: 0.5, pass1Rate: 4 / 6, hardFailsTotal: 1 },
      },
      swapAgreement: { agreed: 22, total: 24, disagreements: 2, rate: 22 / 24 },
      hardFails: { baseline: 2, candidate: 1, delta: -1 },
      overfit: {
        checked: true,
        warning: true,
        dropRate: 0.5,
        threshold: 0.15,
        message: 'Overfit warning: sealed pass^3 trails train by 50.0pp (threshold: >15pp).',
      },
      ratchet: {
        verdict: 'REJECT',
        reason: 'Strict ratchet rejected: 1 check regression(s) detected: accuracy (9→7).',
        regressionCount: 1,
        regressions: [{ id: 'accuracy', label: 'Factual | Accuracy', baselinePassed: 9, candidatePassed: 7, deltaPassed: -2 }],
      },
    },
    checks: [
      {
        id: 'accuracy',
        label: 'Factual | Accuracy',
        kind: 'judge',
        severity: 'check',
        baselinePassed: 9,
        baselineTotal: 9,
        candidatePassed: 7,
        candidateTotal: 9,
        baselineRate: 1,
        candidateRate: 7 / 9,
        deltaPassed: -2,
        regressed: true,
      },
    ],
    cases: [],
  };

  const md = renderMarkdownReport(ledger);
  assert.match(md, /\*\*REJECT\*\*/);
  assert.match(md, /> \[!WARNING\]/);
  assert.match(md, /Anti-Overfit Gate Triggered/);
  assert.match(md, /50\.0pp/);
  assert.match(md, /> \[!CAUTION\]/);
  assert.match(md, /Strict Ratchet Regression \(1\)/);
  assert.match(md, /❌ REGRESSION/);
  assert.match(md, /Pipe \\\| Breaking Suite/);
  assert.match(md, /Factual \\\| Accuracy/);
});

test('generateReportFile supports html (default), markdown, md alias, and rejects unknown formats', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pass3-report-fmt-'));
  try {
    const srcLedger = resolve('examples/real-world-benchmarks/results.json');
    const copyPath = join(dir, 'results.json');
    writeFileSync(copyPath, readFileSync(srcLedger, 'utf8'), 'utf8');

    const htmlRes = generateReportFile(copyPath);
    assert.equal(htmlRes.format, 'html');
    assert.ok(htmlRes.outPath.endsWith('.report.html'));
    assert.ok(existsSync(htmlRes.outPath));

    const mdRes = generateReportFile(copyPath, undefined, { format: 'markdown' });
    assert.equal(mdRes.format, 'markdown');
    assert.ok(mdRes.outPath.endsWith('.summary.md'));
    assert.ok(existsSync(mdRes.outPath));
    assert.match(readFileSync(mdRes.outPath, 'utf8'), /## pass3-eval/);

    const mdAliasRes = generateReportFile(copyPath, join(dir, 'custom.md'), { format: 'md' });
    assert.equal(mdAliasRes.format, 'markdown');
    assert.ok(existsSync(join(dir, 'custom.md')));

    assert.throws(
      () => generateReportFile(copyPath, undefined, { format: 'pdf' }),
      /Unsupported report format/
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('renderHtmlReport hardens crafted numeric fields against XSS and handles invalid dates/rates safely', () => {
  const crafted = {
    schemaVersion: '1.0.0',
    createdAt: 'not-a-valid-date<script>alert(9)</script>',
    suiteName: 'Crafted Numeric Suite',
    config: { runs: '<script>alert("k")</script>' },
    models: {
      generation: { adapter: 'mock', model: 'm' },
      judge: { adapter: 'mock', model: 'j' },
    },
    summary: {
      train: {
        baseline: {
          casesPassed: '<img src=x onerror=alert(1)>',
          casesTotal: '3<script>x</script>',
          trialsPassed: '1<svg onload=alert(1)>',
          trialsTotal: '9<script>y</script>',
          passKRate: '<script>r</script>',
          pass1Rate: 'NaN',
          hardFailsTotal: '2<script>hf</script>',
        },
        candidate: {
          casesPassed: '2<script>c</script>',
          casesTotal: 3,
          trialsPassed: '7<script>t</script>',
          trialsTotal: 9,
          passKRate: 0.667,
          pass1Rate: 0.778,
          hardFailsTotal: '0<script>chf</script>',
        },
      },
      sealed: {
        candidate: {
          casesPassed: '0<script>s</script>',
          casesTotal: 1,
          trialsPassed: '1<script>st</script>',
          trialsTotal: 3,
          passKRate: 0,
        },
      },
      swapAgreement: {
        agreed: '10<script>a</script>',
        total: '12<script>b</script>',
        disagreements: '2<script>d</script>',
        rate: '<script>rate</script>',
      },
      hardFails: {
        baseline: '2<script>hb</script>',
        candidate: '0<script>hc</script>',
        delta: '-2<script>hd</script>',
      },
      overfit: {
        checked: true,
        warning: true,
        dropRate: '<script>drop</script>',
        message: 'Overfit <script>ov</script>',
      },
      ratchet: {
        verdict: 'REJECT',
        reason: 'Regressed <script>rat</script>',
        regressionCount: '1<script>rc</script>',
      },
    },
    checks: [
      {
        id: 'check_id|<script>alert(2)</script>',
        label: 'Crafted Check',
        kind: 'judge',
        severity: 'check',
        baselinePassed: '8<script>bp</script>',
        baselineTotal: '9<script>bt</script>',
        candidatePassed: '6<script>cp</script>',
        candidateTotal: '9<script>ct</script>',
        baselineRate: '<script>br</script>',
        candidateRate: '<script>cr</script>',
        deltaPassed: '-2<script>dp</script>',
        regressed: true,
      },
    ],
    cases: [
      {
        id: 'case|<script>alert(3)</script>',
        title: 'Crafted Case',
        subset: 'train',
        input: 'input',
        baseline: {
          passK: false,
          trialsPassed: '1<script>btp</script>',
          trials: [
            {
              output: 'out',
              passed: false,
              checksPassed: '1<script>bcp</script>',
              checksTotal: '2<script>bct</script>',
              hardFailCount: '1<script>bhf</script>',
              deterministic: [],
              judge: {},
            },
          ],
        },
        candidate: {
          passK: false,
          trialsPassed: '2<script>ctp</script>',
          trials: [
            {
              output: 'out',
              passed: true,
              checksPassed: '2<script>ccp</script>',
              checksTotal: '2<script>cct</script>',
              hardFailCount: '0<script>chf2</script>',
              deterministic: [],
              judge: {},
            },
          ],
        },
        swapMeta: [
          {
            agreed: '2<script>sa</script>',
            total: '2<script>st</script>',
            disagreements: '0<script>sd</script>',
            rate: '<script>sr</script>',
          },
        ],
      },
    ],
  };

  const html = renderHtmlReport(crafted);
  // Only the report's own trailing inline <script> block should exist; zero injected <script>, <img, or <svg onload
  assert.doesNotMatch(html, /<script>alert/);
  assert.doesNotMatch(html, /<script>[a-z0-9]+<\/script>/i);
  assert.doesNotMatch(html, /<img src=x/i);
  assert.doesNotMatch(html, /<svg onload=/i);
  assert.doesNotMatch(html, /NaN%/);
  assert.match(html, /pass\^3 Benchmark Report/);
});

test('renderMarkdownReport escapes crafted c.id, table pipes, backticks, HTML tags, and numeric slots', () => {
  const crafted = {
    schemaVersion: '1.0.0|<script>sv</script>',
    suiteName: 'Suite | <script>s</script>',
    config: { runs: '3<script>k</script>' },
    models: {
      generation: { adapter: 'mock', model: 'm`|<script>gm</script>' },
      judge: { adapter: 'mock', model: 'j`|<script>jm</script>' },
    },
    summary: {
      train: {
        baseline: { casesPassed: '1<script>x</script>', casesTotal: 3, trialsPassed: 3, trialsTotal: 9, pass1Rate: 0.33 },
        candidate: { casesPassed: 2, casesTotal: 3, trialsPassed: 6, trialsTotal: 9, passKRate: 0.67, pass1Rate: 0.67 },
      },
      sealed: {
        candidate: { casesPassed: 0, casesTotal: 1, trialsPassed: 0, trialsTotal: 3, passKRate: 0 },
      },
      swapAgreement: { agreed: '8<script>a</script>', total: 9, disagreements: '1<script>d</script>', rate: 8 / 9 },
      hardFails: { baseline: 2, candidate: 0, delta: '-2<script>hf</script>' },
      overfit: {
        checked: true,
        warning: true,
        dropRate: '0.67<script>dr</script>',
        threshold: 0.15,
        message: 'Drop | <script>ov</script>',
      },
      ratchet: {
        verdict: 'REJECT',
        reason: 'Regression | <script>rr</script>',
        regressionCount: '1<script>rc</script>',
      },
    },
    checks: [
      {
        id: 'bad_id`|injected|<script>alert(1)</script>',
        label: 'Check | <script>lbl</script>',
        kind: 'judge',
        severity: 'check',
        baselinePassed: '9<script>bp</script>',
        baselineTotal: 9,
        candidatePassed: '7<script>cp</script>',
        candidateTotal: 9,
        baselineRate: 1,
        candidateRate: 7 / 9,
        deltaPassed: '-2<script>dp</script>',
        regressed: true,
      },
    ],
    cases: [
      {
        id: 'case_id`|injected|<script>cid</script>',
        title: 'Case | <script>ct</script>',
        subset: 'train',
        baseline: { trialsPassed: '1<script>bt</script>', passK: false },
        candidate: { trialsPassed: '2<script>ct2</script>', passK: false },
        swapMeta: [{ agreed: '2<script>sa</script>', total: 2 }],
      },
    ],
  };

  const md = renderMarkdownReport(crafted);

  // Zero raw <script> tags anywhere in Markdown output
  assert.doesNotMatch(md, /<script>/i);
  // Pipe characters in c.id and case id must be escaped inside both regression banner and tables
  assert.match(md, /bad_id'\\\|injected\\\|&lt;script>alert\(1\)&lt;\/script>/);
  assert.match(md, /case_id'\\\|injected\\\|&lt;script>cid&lt;\/script>/);
  // Regression banner around line 1096 must escape c.id and coerce numbers cleanly
  assert.match(md, /> \*\*Strict Ratchet Regression \(1\):\*\* `bad_id'\\\|injected\\\|&lt;script>alert\(1\)&lt;\/script>` \(0\/9 → 0\/9, 0\)/);
  // Coerced numeric fallback for crafted runs should stay clean k=3
  assert.match(md, /`k=3`/);
});

test('renderHtmlReport and renderMarkdownReport neutralize Infinity, NaN, and negative counts gracefully', () => {
  const edgeLedger = {
    suiteName: 'Edge Numeric Ledger',
    config: { runs: 0 },
    summary: {
      train: {
        baseline: { casesPassed: -5, casesTotal: Number.POSITIVE_INFINITY, trialsPassed: Number.NaN, trialsTotal: -1, pass1Rate: Number.NaN },
        candidate: { casesPassed: Number.NaN, casesTotal: 3, trialsPassed: 3, trialsTotal: 9, passKRate: Number.POSITIVE_INFINITY, pass1Rate: Number.NEGATIVE_INFINITY },
      },
      swapAgreement: { agreed: -2, total: Number.NaN, disagreements: Number.POSITIVE_INFINITY, rate: Number.NaN },
      hardFails: { baseline: -1, candidate: Number.NaN, delta: Number.POSITIVE_INFINITY },
      ratchet: { verdict: 'REJECT', reason: 'Edge test', regressionCount: -3 },
    },
    checks: [],
    cases: [],
  };

  const html = renderHtmlReport(edgeLedger);
  const md = renderMarkdownReport(edgeLedger);

  assert.doesNotMatch(html, /NaN|Infinity/);
  assert.doesNotMatch(md, /NaN|Infinity/);
  assert.match(html, /pass\^1 Benchmark Report/);
  assert.match(md, /`k=1`/);
});
