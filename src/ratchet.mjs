/**
 * Strict pass^k scoring, non-regression ratchet, and sealed holdout anti-overfit gate.
 */

export const DEFAULT_OVERFIT_DROP_THRESHOLD = 0.15; // 15 percentage points

/**
 * Resolve the required minimum passed checks for a single trial to pass.
 * - If passThreshold is "all" or null/undefined with <= 2 checks => totalChecks
 * - If passThreshold is a fraction (0 < n <= 1) => Math.ceil(totalChecks * passThreshold)
 * - If passThreshold is an integer > 1 => Math.min(totalChecks, passThreshold)
 * - Default when totalChecks >= 3: totalChecks (or explicit config value)
 */
export function resolveMinChecksRequired(totalChecks, passThreshold = 'all') {
  if (totalChecks <= 0) return 0;
  if (passThreshold === 'all' || passThreshold === undefined || passThreshold === null) {
    return totalChecks;
  }
  if (passThreshold === 'n-1') {
    return Math.max(1, totalChecks - 1);
  }
  if (typeof passThreshold === 'number') {
    if (passThreshold > 0 && passThreshold <= 1) {
      return Math.ceil(totalChecks * passThreshold);
    }
    return Math.max(0, Math.min(totalChecks, Math.floor(passThreshold)));
  }
  return totalChecks;
}

/**
 * Evaluate whether a single trial passes:
 * MUST have 0 hard fails AND meet the binary check pass threshold.
 */
export function evaluateTrialPass({
  hardFailCount = 0,
  checksPassed = 0,
  checksTotal = 0,
  passThreshold = 'all',
}) {
  const required = resolveMinChecksRequired(checksTotal, passThreshold);
  const passed = hardFailCount === 0 && checksPassed >= required;
  return {
    passed,
    hardFailCount,
    checksPassed,
    checksTotal,
    requiredChecks: required,
  };
}

/**
 * Compute aggregate pass^k and pass@1 metrics for a list of case entries on a given variant.
 */
export function computeSubsetStats(cases, variantKey, runsPerCase) {
  const caseCount = cases.length;
  if (caseCount === 0) {
    return {
      casesTotal: 0,
      casesPassed: 0,
      passKRate: null,
      trialsTotal: 0,
      trialsPassed: 0,
      pass1Rate: null,
      hardFailsTotal: 0,
      checksPassedTotal: 0,
      checksPossibleTotal: 0,
    };
  }

  let casesPassed = 0;
  let trialsTotal = 0;
  let trialsPassed = 0;
  let hardFailsTotal = 0;
  let checksPassedTotal = 0;
  let checksPossibleTotal = 0;

  for (const c of cases) {
    const trials = c[variantKey]?.trials || [];
    const expectedK = runsPerCase || trials.length;
    const passedInCase = trials.filter((t) => t.passed).length;
    const casePassesK = trials.length >= expectedK && expectedK > 0 && trials.every((t) => t.passed);

    if (casePassesK) casesPassed += 1;
    trialsTotal += trials.length;
    trialsPassed += passedInCase;

    for (const t of trials) {
      hardFailsTotal += Number(t.hardFailCount || 0);
      checksPassedTotal += Number(t.checksPassed || 0);
      checksPossibleTotal += Number(t.checksTotal || 0);
    }
  }

  return {
    casesTotal: caseCount,
    casesPassed,
    passKRate: casesPassed / caseCount,
    trialsTotal,
    trialsPassed,
    pass1Rate: trialsTotal > 0 ? trialsPassed / trialsTotal : 0,
    hardFailsTotal,
    checksPassedTotal,
    checksPossibleTotal,
  };
}

/**
 * Compute per-check baseline vs candidate scores across the selected cases (usually train).
 * Any individual check where candidate passes < baseline passes is marked regressed=true.
 */
export function computePerCheckComparison(cases, checkCatalog = []) {
  const map = new Map();

  for (const item of checkCatalog) {
    map.set(item.id, {
      id: item.id,
      label: item.label || item.id,
      kind: item.kind || 'judge', // 'deterministic' | 'judge'
      severity: item.severity || 'check',
      baselinePassed: 0,
      baselineTotal: 0,
      candidatePassed: 0,
      candidateTotal: 0,
    });
  }

  const recordTrialChecks = (trial, side) => {
    for (const det of trial.deterministic || []) {
      if (!map.has(det.id)) {
        map.set(det.id, {
          id: det.id,
          label: det.label || det.id,
          kind: 'deterministic',
          severity: det.severity || 'hard_fail',
          baselinePassed: 0,
          baselineTotal: 0,
          candidatePassed: 0,
          candidateTotal: 0,
        });
      }
      const row = map.get(det.id);
      if (side === 'baseline') {
        row.baselineTotal += 1;
        if (det.pass) row.baselinePassed += 1;
      } else {
        row.candidateTotal += 1;
        if (det.pass) row.candidatePassed += 1;
      }
    }

    for (const [id, verdict] of Object.entries(trial.judge || {})) {
      if (!map.has(id)) {
        map.set(id, {
          id,
          label: verdict.label || id,
          kind: 'judge',
          severity: 'check',
          baselinePassed: 0,
          baselineTotal: 0,
          candidatePassed: 0,
          candidateTotal: 0,
        });
      }
      const row = map.get(id);
      if (side === 'baseline') {
        row.baselineTotal += 1;
        if (verdict.pass) row.baselinePassed += 1;
      } else {
        row.candidateTotal += 1;
        if (verdict.pass) row.candidatePassed += 1;
      }
    }
  };

  for (const c of cases) {
    for (const t of c.baseline?.trials || []) recordTrialChecks(t, 'baseline');
    for (const t of c.candidate?.trials || []) recordTrialChecks(t, 'candidate');
  }

  return Array.from(map.values()).map((row) => {
    const baselineRate = row.baselineTotal > 0 ? row.baselinePassed / row.baselineTotal : 0;
    const candidateRate = row.candidateTotal > 0 ? row.candidatePassed / row.candidateTotal : 0;
    const deltaPassed = row.candidatePassed - row.baselinePassed;
    const deltaRate = candidateRate - baselineRate;
    const regressed = row.candidatePassed < row.baselinePassed || candidateRate < baselineRate - 1e-9;

    return {
      ...row,
      baselineRate,
      candidateRate,
      deltaPassed,
      deltaRate,
      regressed,
    };
  });
}

/**
 * Evaluate the strict non-regression ratchet and sealed anti-overfit gate.
 */
export function evaluateRatchet({
  cases,
  runsPerCase = 3,
  checkCatalog = [],
  overfitDropThreshold = DEFAULT_OVERFIT_DROP_THRESHOLD,
}) {
  const trainCases = cases.filter((c) => c.subset !== 'sealed');
  const sealedCases = cases.filter((c) => c.subset === 'sealed');
  const scoringCases = trainCases.length > 0 ? trainCases : cases;

  const trainBaseline = computeSubsetStats(trainCases, 'baseline', runsPerCase);
  const trainCandidate = computeSubsetStats(trainCases, 'candidate', runsPerCase);
  const sealedBaseline = computeSubsetStats(sealedCases, 'baseline', runsPerCase);
  const sealedCandidate = computeSubsetStats(sealedCases, 'candidate', runsPerCase);
  const overallBaseline = computeSubsetStats(cases, 'baseline', runsPerCase);
  const overallCandidate = computeSubsetStats(cases, 'candidate', runsPerCase);

  const perCheck = computePerCheckComparison(scoringCases, checkCatalog);
  const perCheckAll = computePerCheckComparison(cases, checkCatalog);
  const regressions = perCheck.filter((c) => c.regressed);

  // Swap agreement aggregation across all cases and trials
  let swapAgreed = 0;
  let swapTotal = 0;
  let swapDisagreements = 0;
  for (const c of cases) {
    for (const pair of c.swapMeta || []) {
      swapAgreed += Number(pair.agreed || 0);
      swapTotal += Number(pair.total || 0);
      swapDisagreements += Number(pair.disagreements || 0);
    }
  }
  const swapAgreementRate = swapTotal > 0 ? swapAgreed / swapTotal : 1;

  // Hard fails delta (candidate - baseline; negative is improvement)
  const hardFailsBaseline = overallBaseline.hardFailsTotal;
  const hardFailsCandidate = overallCandidate.hardFailsTotal;
  const hardFailsDelta = hardFailsCandidate - hardFailsBaseline;

  // Sealed anti-overfit detection: >15% drop from train pass^k to sealed pass^k (or trial pass rate if train/sealed pass^k tie)
  let overfit = {
    checked: false,
    warning: false,
    trainPassKRate: trainCandidate.passKRate,
    sealedPassKRate: sealedCandidate.passKRate,
    dropRate: null,
    threshold: overfitDropThreshold,
    message: 'No sealed holdout cases evaluated in this run.',
  };

  if (trainCases.length > 0 && sealedCases.length > 0) {
    const dropRate = trainCandidate.passKRate - sealedCandidate.passKRate;
    const warning = dropRate > overfitDropThreshold + 1e-9;
    const dropPct = (dropRate * 100).toFixed(1);
    const thresholdPct = (overfitDropThreshold * 100).toFixed(0);
    overfit = {
      checked: true,
      warning,
      trainPassKRate: trainCandidate.passKRate,
      sealedPassKRate: sealedCandidate.passKRate,
      dropRate,
      threshold: overfitDropThreshold,
      message: warning
        ? `Overfit warning: sealed pass^${runsPerCase} trails train by ${dropPct}pp (threshold: >${thresholdPct}pp).`
        : dropRate > 0
          ? `Sealed holdout within threshold (${dropPct}pp drop <= ${thresholdPct}pp).`
          : `Sealed holdout matches or exceeds train (${Math.abs(Number(dropPct)).toFixed(1)}pp delta).`,
    };
  }

  // Strict Non-Regression Ratchet Decision
  const primaryBaseline = trainCases.length > 0 ? trainBaseline : overallBaseline;
  const primaryCandidate = trainCases.length > 0 ? trainCandidate : overallCandidate;

  const hasPassKLift = primaryCandidate.casesPassed > primaryBaseline.casesPassed;
  const hasTrialLift = primaryCandidate.trialsPassed > primaryBaseline.trialsPassed;
  const hasCheckLift = primaryCandidate.checksPassedTotal > primaryBaseline.checksPassedTotal;
  const hasHardFailDrop = primaryCandidate.hardFailsTotal < primaryBaseline.hardFailsTotal;
  const hasAnyLift = hasPassKLift || hasTrialLift || hasCheckLift || hasHardFailDrop;

  let verdict = 'REJECT';
  let reason = '';

  if (regressions.length > 0) {
    verdict = 'REJECT';
    const names = regressions.map((r) => `${r.id} (${r.baselinePassed}→${r.candidatePassed})`).join(', ');
    reason = `Strict ratchet rejected: ${regressions.length} check regression(s) detected: ${names}.`;
  } else if (!hasAnyLift) {
    verdict = 'REJECT';
    reason = 'No measurable lift over baseline across pass^k, trials, checks, or hard fails.';
  } else {
    verdict = 'KEEP';
    const parts = [];
    if (hasPassKLift) {
      parts.push(`+${primaryCandidate.casesPassed - primaryBaseline.casesPassed} pass^${runsPerCase} cases`);
    }
    if (hasTrialLift) {
      parts.push(`+${primaryCandidate.trialsPassed - primaryBaseline.trialsPassed} passed trials`);
    }
    if (hasHardFailDrop) {
      parts.push(`${primaryCandidate.hardFailsTotal - primaryBaseline.hardFailsTotal} hard fails`);
    }
    if (parts.length === 0 && hasCheckLift) {
      parts.push(`+${primaryCandidate.checksPassedTotal - primaryBaseline.checksPassedTotal} passed checks`);
    }
    reason = `Zero regressions and clear lift (${parts.join(', ')}).`;
  }

  return {
    train: {
      baseline: trainBaseline,
      candidate: trainCandidate,
    },
    sealed: {
      baseline: sealedBaseline,
      candidate: sealedCandidate,
    },
    overall: {
      baseline: overallBaseline,
      candidate: overallCandidate,
    },
    swapAgreement: {
      agreed: swapAgreed,
      total: swapTotal,
      disagreements: swapDisagreements,
      rate: swapAgreementRate,
    },
    hardFails: {
      baseline: hardFailsBaseline,
      candidate: hardFailsCandidate,
      delta: hardFailsDelta,
    },
    overfit,
    ratchet: {
      verdict,
      reason,
      regressionCount: regressions.length,
      regressions: regressions.map((r) => ({
        id: r.id,
        label: r.label,
        baselinePassed: r.baselinePassed,
        candidatePassed: r.candidatePassed,
        deltaPassed: r.deltaPassed,
      })),
    },
    checks: perCheck,
    checksAll: perCheckAll,
  };
}
