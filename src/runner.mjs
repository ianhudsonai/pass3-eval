import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createAdapter } from './adapters/index.mjs';
import { runDeterministicChecks } from './checks.mjs';
import { runOrderSwappedJudge } from './judge.mjs';
import { evaluateRatchet, evaluateTrialPass } from './ratchet.mjs';

export const LEDGER_SCHEMA_VERSION = '1.0.0';

/**
 * Simple zero-dependency bounded concurrency pool.
 */
async function mapWithConcurrency(items, concurrency, worker) {
  const limit = Math.max(1, Number(concurrency) || 1);
  const results = new Array(items.length);
  let cursor = 0;

  async function runNext() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runNext());
  await Promise.all(workers);
  return results;
}

function formatRunTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    '-',
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join('');
}

/**
 * Execute a full pass^k evaluation suite (baseline vs candidate) with deterministic pre-checks,
 * order-swapped blind judging, strict non-regression ratchet, and versioned JSON ledger output.
 */
export async function runEvalSuite(suite, options = {}) {
  const {
    dryRun = false,
    writeLedger = true,
    outPath = null,
    onProgress = null,
  } = options;

  const startedAt = new Date();
  const runs = Math.max(1, Number(suite.runs) || 3);
  const concurrency = Math.max(1, Number(suite.concurrency) || 6);

  const genAdapter = dryRun
    ? createAdapter({ type: 'mock', model: 'mock-dry-run', fixtures: suite.mockFixtures || null })
    : createAdapter(
        suite.adapterConfig?.type === 'mock' && suite.mockFixtures
          ? { ...suite.adapterConfig, fixtures: suite.mockFixtures }
          : suite.adapterConfig
      );

  const judgeAdapter = dryRun
    ? createAdapter({ type: 'mock', model: 'mock-dry-run-judge', fixtures: suite.mockFixtures || null })
    : createAdapter(
        suite.judgeAdapterConfig?.type === 'mock' && suite.mockFixtures
          ? { ...suite.judgeAdapterConfig, fixtures: suite.mockFixtures }
          : suite.judgeAdapterConfig
      );

  // Build flat trial jobs: one job per (case, trial) so baseline + candidate + swapped judge
  // run cleanly in bounded parallel batches.
  const jobs = [];
  for (const item of suite.cases) {
    for (let trial = 1; trial <= runs; trial += 1) {
      jobs.push({ caseItem: item, trial });
    }
  }

  let completedJobs = 0;
  const trialOutputs = await mapWithConcurrency(jobs, concurrency, async ({ caseItem, trial }) => {
    const [baseGen, candGen] = await Promise.all([
      genAdapter.generate({
        role: 'generation',
        system: suite.baselinePrompt,
        prompt: caseItem.input,
        meta: {
          caseId: caseItem.id,
          subset: caseItem.subset,
          variant: 'baseline',
          trial,
        },
      }),
      genAdapter.generate({
        role: 'generation',
        system: suite.candidatePrompt,
        prompt: caseItem.input,
        meta: {
          caseId: caseItem.id,
          subset: caseItem.subset,
          variant: 'candidate',
          trial,
        },
      }),
    ]);

    const [baseDet, candDet, judgeRes] = await Promise.all([
      runDeterministicChecks(baseGen.text, suite.deterministicChecks, {
        caseId: caseItem.id,
        variant: 'baseline',
        trial,
        cwd: suite.suiteDir,
      }),
      runDeterministicChecks(candGen.text, suite.deterministicChecks, {
        caseId: caseItem.id,
        variant: 'candidate',
        trial,
        cwd: suite.suiteDir,
      }),
      runOrderSwappedJudge({
        adapter: judgeAdapter,
        caseId: caseItem.id,
        trial,
        caseInput: caseItem.input,
        reference: caseItem.reference,
        rubric: suite.rubric,
        checks: suite.judgeChecks,
        baselineOutput: baseGen.text,
        candidateOutput: candGen.text,
      }),
    ]);

    const buildTrialRecord = (gen, det, judgeVerdicts) => {
      const judgeEntries = Object.values(judgeVerdicts);
      const softDetEntries = det.softChecks;
      const checksTotal = judgeEntries.length + softDetEntries.length;
      const checksPassed =
        judgeEntries.filter((v) => v.pass).length +
        softDetEntries.filter((v) => v.pass).length;

      const verdict = evaluateTrialPass({
        hardFailCount: det.hardFailCount,
        checksPassed,
        checksTotal,
        passThreshold: suite.passThreshold,
      });

      return {
        trial,
        output: gen.text,
        latencyMs: gen.latencyMs ?? 0,
        deterministic: det.results,
        hardFailCount: det.hardFailCount,
        judge: judgeVerdicts,
        checksPassed: verdict.checksPassed,
        checksTotal: verdict.checksTotal,
        requiredChecks: verdict.requiredChecks,
        passed: verdict.passed,
      };
    };

    const baselineTrial = buildTrialRecord(baseGen, baseDet, judgeRes.baseline);
    const candidateTrial = buildTrialRecord(candGen, candDet, judgeRes.candidate);

    completedJobs += 1;
    if (typeof onProgress === 'function') {
      onProgress({
        completed: completedJobs,
        total: jobs.length,
        caseId: caseItem.id,
        trial,
      });
    }

    return {
      caseId: caseItem.id,
      trial,
      baselineTrial,
      candidateTrial,
      swapMeta: {
        trial,
        ...judgeRes.swapAgreement,
        pairwise: judgeRes.pairwise,
        parseErrors: judgeRes.parseErrors,
      },
    };
  });

  // Re-group trials into ordered case records
  const caseResults = suite.cases.map((caseItem) => {
    const matched = trialOutputs
      .filter((t) => t.caseId === caseItem.id)
      .sort((a, b) => a.trial - b.trial);

    const baselineTrials = matched.map((m) => m.baselineTrial);
    const candidateTrials = matched.map((m) => m.candidateTrial);
    const swapMeta = matched.map((m) => m.swapMeta);

    const baselinePassK = baselineTrials.length === runs && baselineTrials.every((t) => t.passed);
    const candidatePassK = candidateTrials.length === runs && candidateTrials.every((t) => t.passed);

    return {
      id: caseItem.id,
      title: caseItem.title,
      subset: caseItem.subset,
      input: caseItem.input,
      reference: caseItem.reference || '',
      baseline: {
        passK: baselinePassK,
        trialsPassed: baselineTrials.filter((t) => t.passed).length,
        trialsTotal: baselineTrials.length,
        trials: baselineTrials,
      },
      candidate: {
        passK: candidatePassK,
        trialsPassed: candidateTrials.filter((t) => t.passed).length,
        trialsTotal: candidateTrials.length,
        trials: candidateTrials,
      },
      swapMeta,
    };
  });

  const checkCatalog = [
    ...suite.deterministicChecks.map((c) => ({
      id: c.id,
      label: c.label || c.id,
      kind: 'deterministic',
      severity: c.severity || 'hard_fail',
    })),
    ...suite.judgeChecks.map((c) => ({
      id: c.id,
      label: c.label || c.id,
      kind: 'judge',
      severity: 'check',
    })),
  ];

  const evaluation = evaluateRatchet({
    cases: caseResults,
    runsPerCase: runs,
    checkCatalog,
    overfitDropThreshold: suite.overfitDropThreshold,
  });

  const finishedAt = new Date();
  const ledger = {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    createdAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAt.getTime(),
    dryRun,
    suiteName: suite.suiteName,
    description: suite.description,
    config: {
      runs,
      concurrency,
      subset: suite.subset,
      passThreshold: suite.passThreshold,
      overfitDropThreshold: suite.overfitDropThreshold,
      baselineLabel: suite.baselineLabel,
      candidateLabel: suite.candidateLabel,
    },
    models: {
      generation: {
        adapter: genAdapter.name,
        model: genAdapter.model,
      },
      judge: {
        adapter: judgeAdapter.name,
        model: judgeAdapter.model,
      },
    },
    summary: {
      train: evaluation.train,
      sealed: evaluation.sealed,
      overall: evaluation.overall,
      swapAgreement: evaluation.swapAgreement,
      hardFails: evaluation.hardFails,
      overfit: evaluation.overfit,
      ratchet: evaluation.ratchet,
    },
    checks: evaluation.checks,
    checksAll: evaluation.checksAll,
    cases: caseResults,
  };

  let ledgerPath = null;
  if (writeLedger) {
    if (outPath) {
      ledgerPath = resolve(outPath);
      mkdirSync(resolve(ledgerPath, '..'), { recursive: true });
    } else {
      const runDir = join(suite.runsDir, formatRunTimestamp(finishedAt));
      mkdirSync(runDir, { recursive: true });
      ledgerPath = join(runDir, 'results.json');
    }
    writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
  }

  return { ledger, ledgerPath };
}
