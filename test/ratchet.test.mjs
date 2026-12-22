import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateRatchet,
  evaluateTrialPass,
  resolveMinChecksRequired,
} from '../src/ratchet.mjs';

function makeTrial(passed, { hardFails = 0, c1 = passed, c2 = passed } = {}) {
  return {
    passed,
    hardFailCount: hardFails,
    checksPassed: (c1 ? 1 : 0) + (c2 ? 1 : 0),
    checksTotal: 2,
    deterministic: [
      { id: 'det_no_hype', label: 'No hype', severity: 'hard_fail', pass: hardFails === 0 },
    ],
    judge: {
      c1: { label: 'Check 1', pass: c1 },
      c2: { label: 'Check 2', pass: c2 },
    },
  };
}

test('pass^k requires ALL k/k runs to pass with 0 hard fails and check threshold met', () => {
  assert.equal(resolveMinChecksRequired(5, 'all'), 5);
  assert.equal(resolveMinChecksRequired(5, 'n-1'), 4);
  assert.equal(resolveMinChecksRequired(5, 0.8), 4);

  const failedHard = evaluateTrialPass({
    hardFailCount: 1,
    checksPassed: 5,
    checksTotal: 5,
    passThreshold: 'all',
  });
  assert.equal(failedHard.passed, false);

  const passedClean = evaluateTrialPass({
    hardFailCount: 0,
    checksPassed: 5,
    checksTotal: 5,
    passThreshold: 'all',
  });
  assert.equal(passedClean.passed, true);

  // Case with 2/3 trials passing must NOT pass pass^3!
  const cases = [
    {
      id: '01',
      subset: 'train',
      baseline: { trials: [makeTrial(false, { hardFails: 1 }), makeTrial(false, { hardFails: 1 }), makeTrial(false, { hardFails: 1 })] },
      candidate: { trials: [makeTrial(true), makeTrial(true), makeTrial(false, { c2: false })] },
      swapMeta: [{ agreed: 4, total: 4, disagreements: 0 }],
    },
  ];
  const res = evaluateRatchet({ cases, runsPerCase: 3 });
  assert.equal(res.train.candidate.trialsPassed, 2);
  assert.equal(res.train.candidate.casesPassed, 0); // strict pass^3!
  assert.equal(res.train.candidate.passKRate, 0);
  assert.ok(res.train.candidate.pass1Rate > 0.6); // pass@1 hides flakiness
});

test('strict non-regression ratchet REJECTS if ANY single check drops below baseline', () => {
  const cases = [
    {
      id: '01',
      subset: 'train',
      baseline: {
        trials: [
          makeTrial(false, { c1: true, c2: false }),
          makeTrial(false, { c1: true, c2: false }),
          makeTrial(false, { c1: true, c2: false }),
        ],
      },
      candidate: {
        // c2 improves 0 -> 3, but c1 drops 3 -> 2 -> MUST REJECT!
        trials: [
          makeTrial(true, { c1: true, c2: true }),
          makeTrial(true, { c1: true, c2: true }),
          makeTrial(false, { c1: false, c2: true }),
        ],
      },
      swapMeta: [],
    },
  ];

  const res = evaluateRatchet({ cases, runsPerCase: 3 });
  assert.equal(res.ratchet.verdict, 'REJECT');
  assert.equal(res.ratchet.regressionCount, 1);
  assert.equal(res.ratchet.regressions[0].id, 'c1');
  assert.equal(res.checks.find((c) => c.id === 'c1').regressed, true);
});

test('strict ratchet KEEPs when zero checks regress and candidate lifts over baseline', () => {
  const cases = [
    {
      id: '01',
      subset: 'train',
      baseline: {
        trials: [
          makeTrial(false, { hardFails: 1, c1: false, c2: false }),
          makeTrial(false, { hardFails: 1, c1: false, c2: false }),
          makeTrial(false, { hardFails: 1, c1: false, c2: false }),
        ],
      },
      candidate: {
        trials: [makeTrial(true), makeTrial(true), makeTrial(true)],
      },
      swapMeta: [{ agreed: 12, total: 12, disagreements: 0 }],
    },
  ];

  const res = evaluateRatchet({ cases, runsPerCase: 3 });
  assert.equal(res.ratchet.verdict, 'KEEP');
  assert.equal(res.ratchet.regressionCount, 0);
  assert.equal(res.hardFails.delta, -3);
  assert.equal(res.train.candidate.casesPassed, 1);
});

test('sealed.txt anti-overfit gate flags >15% train-vs-sealed pass^3 drop', () => {
  const cases = [
    {
      id: 'train-01',
      subset: 'train',
      baseline: { trials: [makeTrial(false), makeTrial(false), makeTrial(false)] },
      candidate: { trials: [makeTrial(true), makeTrial(true), makeTrial(true)] },
      swapMeta: [],
    },
    {
      id: 'train-02',
      subset: 'train',
      baseline: { trials: [makeTrial(false), makeTrial(false), makeTrial(false)] },
      candidate: { trials: [makeTrial(true), makeTrial(true), makeTrial(true)] },
      swapMeta: [],
    },
    {
      id: 'sealed-01',
      subset: 'sealed',
      baseline: { trials: [makeTrial(false), makeTrial(false), makeTrial(false)] },
      candidate: { trials: [makeTrial(false), makeTrial(false), makeTrial(false)] },
      swapMeta: [],
    },
  ];

  const res = evaluateRatchet({ cases, runsPerCase: 3 });
  assert.equal(res.overfit.checked, true);
  assert.equal(res.overfit.warning, true);
  assert.equal(res.overfit.dropRate, 1);
  assert.match(res.overfit.message, /Overfit warning/i);
});
