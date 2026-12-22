import assert from 'node:assert/strict';
import test from 'node:test';
import { createMockAdapter } from '../src/adapters/mock.mjs';
import { parseJudgeJson, runOrderSwappedJudge } from '../src/judge.mjs';

const CHECKS = [
  { id: 'has_metric', label: 'Has concrete metric', description: 'Includes measured numbers.' },
  { id: 'no_fluff', label: 'No fluff', description: 'Plain direct language.' },
];

test('parseJudgeJson extracts fenced JSON and fails closed on garbage', () => {
  const fenced = parseJudgeJson(
    '```json\n{"responseA":{"has_metric":{"pass":true,"quote":"120ms"},"no_fluff":{"pass":false,"quote":"hype"}},"responseB":{"has_metric":{"pass":true,"quote":"90ms"},"no_fluff":{"pass":true,"quote":"plain"}},"winner":"B"}\n```',
    CHECKS
  );
  assert.equal(fenced.parseError, false);
  assert.equal(fenced.responseA.has_metric.pass, true);
  assert.equal(fenced.responseA.no_fluff.pass, false);
  assert.equal(fenced.winner, 'B');

  const broken = parseJudgeJson('not json at all', CHECKS);
  assert.equal(broken.parseError, true);
  assert.equal(broken.responseA.has_metric.pass, false);
  assert.equal(broken.responseB.no_fluff.pass, false);
});

test('order-swapped judge resolves ANY swap disagreement to NO (anti-position-bias)', async () => {
  // Position-biased judge that always approves slot A and rejects slot B!
  const biasedAdapter = createMockAdapter({
    judgeResponses: async () =>
      JSON.stringify({
        responseA: {
          has_metric: { pass: true, quote: 'Favored slot A' },
          no_fluff: { pass: true, quote: 'Favored slot A' },
        },
        responseB: {
          has_metric: { pass: false, quote: 'Penalized slot B' },
          no_fluff: { pass: false, quote: 'Penalized slot B' },
        },
        winner: 'A',
      }),
  });

  const result = await runOrderSwappedJudge({
    adapter: biasedAdapter,
    caseId: '01',
    trial: 1,
    caseInput: 'Test input',
    checks: CHECKS,
    baselineOutput: 'Baseline output',
    candidateOutput: 'Candidate output',
  });

  // Pass A approved baseline (slot A) and rejected candidate (slot B);
  // Pass B approved candidate (slot A) and rejected baseline (slot B).
  // Every single check disagreed across the swap -> ALL must resolve to NO!
  assert.equal(result.baseline.has_metric.pass, false);
  assert.equal(result.baseline.has_metric.disagreement, true);
  assert.equal(result.candidate.has_metric.pass, false);
  assert.equal(result.candidate.has_metric.disagreement, true);
  assert.equal(result.swapAgreement.agreed, 0);
  assert.equal(result.swapAgreement.disagreements, 4);
  assert.equal(result.swapAgreement.rate, 0);
  assert.equal(result.pairwise.agreed, false);
  assert.equal(result.pairwise.resolvedWinner, 'TIE');
});

test('order-swapped judge records 100% agreement when Pass A and Pass B agree', async () => {
  const consistentAdapter = createMockAdapter({
    judgeResponses: async (req) => {
      // Check whether slot A is candidate by looking at text
      const isCandidateFirst = req.prompt.includes('<<<RESPONSE_A>>>\nCandidate clean');
      const candVerdict = {
        has_metric: { pass: true, quote: '95ms verified' },
        no_fluff: { pass: true, quote: 'direct' },
      };
      const baseVerdict = {
        has_metric: { pass: false, quote: 'missing' },
        no_fluff: { pass: false, quote: 'hype' },
      };
      return JSON.stringify({
        responseA: isCandidateFirst ? candVerdict : baseVerdict,
        responseB: isCandidateFirst ? baseVerdict : candVerdict,
        winner: isCandidateFirst ? 'A' : 'B',
      });
    },
  });

  const result = await runOrderSwappedJudge({
    adapter: consistentAdapter,
    caseId: '02',
    trial: 1,
    caseInput: 'Test input',
    checks: CHECKS,
    baselineOutput: 'Baseline hype',
    candidateOutput: 'Candidate clean 95ms',
  });

  assert.equal(result.swapAgreement.rate, 1);
  assert.equal(result.swapAgreement.disagreements, 0);
  assert.equal(result.baseline.has_metric.pass, false);
  assert.equal(result.candidate.has_metric.pass, true);
  assert.equal(result.candidate.no_fluff.pass, true);
  assert.equal(result.pairwise.agreed, true);
  assert.equal(result.pairwise.resolvedWinner, 'candidate');
});
