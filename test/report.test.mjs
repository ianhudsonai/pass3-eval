import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { evaluateRatchet } from '../src/ratchet.mjs';
import { escapeHtml, renderHtmlReport } from '../src/report.mjs';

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
});
