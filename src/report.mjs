import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'));

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeNumber(value, fallback = 0) {
  if (typeof value === 'boolean' || value === null || value === undefined || value === '') {
    return fallback;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function safeInt(value, fallback = 0) {
  return Math.trunc(safeNumber(value, fallback));
}

function safeCount(value, fallback = 0) {
  const n = safeInt(value, fallback);
  return n < 0 ? fallback : n;
}

function safeRate(value) {
  if (typeof value === 'boolean' || value === null || value === undefined || value === '') {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function fmtPct(rate) {
  const n = safeRate(rate);
  if (n === null) return '—';
  return `${(n * 100).toFixed(n === 0 || n === 1 ? 0 : 1)}%`;
}

function fmtSigned(value) {
  const n = safeNumber(value, 0);
  if (n > 0) return `+${n}`;
  return String(n);
}

function renderCheckBarSvg(check) {
  const width = 220;
  const baseRate = safeNumber(check.baselineRate, 0);
  const candRate = safeNumber(check.candidateRate, 0);
  const deltaPassed = safeNumber(check.deltaPassed, 0);
  const baseW = Math.round(Math.max(0, Math.min(1, baseRate)) * width);
  const candW = Math.round(Math.max(0, Math.min(1, candRate)) * width);
  const candColor = check.regressed
    ? '#FF6B61'
    : deltaPassed > 0
      ? '#5EDB82'
      : '#F3D438';

  return `<svg class="bar-svg" viewBox="0 0 ${width} 26" width="100%" height="26" role="img" aria-label="${escapeHtml(
    `${check.label || check.id}: baseline ${fmtPct(baseRate)}, candidate ${fmtPct(candRate)}`
  )}">
    <rect x="0" y="2" width="${width}" height="8" rx="4" fill="#232328" />
    <rect x="0" y="2" width="${baseW}" height="8" rx="4" fill="#6E6B65" />
    <rect x="0" y="15" width="${width}" height="9" rx="4" fill="#232328" />
    <rect x="0" y="15" width="${candW}" height="9" rx="4" fill="${candColor}" />
  </svg>`;
}

function renderVerdictList(trial) {
  const detItems = (trial.deterministic || []).map((d) => {
    const cls = d.pass ? 'v-pass' : 'v-fail';
    const badge = d.pass ? 'PASS' : d.severity === 'hard_fail' ? 'HARD FAIL' : 'FAIL';
    return `<li class="verdict-item ${cls}">
      <div class="verdict-top">
        <span class="verdict-name">${escapeHtml(d.label || d.id)}</span>
        <span class="mini-pill ${cls}">${badge}</span>
      </div>
      <div class="verdict-meta">deterministic · ${escapeHtml(d.reason || '')}</div>
    </li>`;
  });

  const judgeItems = Object.entries(trial.judge || {}).map(([id, v]) => {
    const cls = v.pass ? 'v-pass' : 'v-fail';
    const swapBadge = v.disagreement
      ? '<span class="mini-pill v-warn">SWAP DISAGREE → NO</span>'
      : `<span class="mini-pill v-muted">A:${v.passA ? 'Y' : 'N'} · B:${v.passB ? 'Y' : 'N'}</span>`;
    return `<li class="verdict-item ${cls}">
      <div class="verdict-top">
        <span class="verdict-name">${escapeHtml(v.label || id)}</span>
        <span class="verdict-pills">
          ${swapBadge}
          <span class="mini-pill ${cls}">${v.pass ? 'YES' : 'NO'}</span>
        </span>
      </div>
      ${v.quote ? `<div class="verdict-meta">“${escapeHtml(v.quote)}”</div>` : ''}
    </li>`;
  });

  return `<ul class="verdict-list">${detItems.join('')}${judgeItems.join('')}</ul>`;
}

function renderTrialPane(caseItem, trialIdx, runs) {
  const baseTrial = caseItem.baseline?.trials?.[trialIdx];
  const candTrial = caseItem.candidate?.trials?.[trialIdx];
  const swap = caseItem.swapMeta?.[trialIdx];
  if (!baseTrial || !candTrial) return '';

  const runsSafe = Math.max(1, safeInt(runs, 3));
  const trialNum = safeInt(trialIdx, 0) + 1;

  const swapAgreed = safeCount(swap?.agreed, 0);
  const swapTotal = safeCount(swap?.total, 0);
  const swapDisagreements = safeCount(swap?.disagreements, 0);
  const swapText = swap
    ? `${swapAgreed}/${swapTotal} checks agreed (${fmtPct(swap.rate)})${
        swapDisagreements > 0 ? ` · ${swapDisagreements} disagreement(s) forced to NO` : ''
      }`
    : 'No judge checks';

  const pairwiseText = swap?.pairwise
    ? `Pairwise: ${String(swap.pairwise.resolvedWinner || '').toUpperCase()} (Pass A: ${String(swap.pairwise.passAWinner || '')}, Pass B: ${String(swap.pairwise.passBWinner || '')})`
    : '';

  const baseChecksPassed = safeCount(baseTrial.checksPassed, 0);
  const baseChecksTotal = safeCount(baseTrial.checksTotal, 0);
  const baseHardFails = safeCount(baseTrial.hardFailCount, 0);
  const candChecksPassed = safeCount(candTrial.checksPassed, 0);
  const candChecksTotal = safeCount(candTrial.checksTotal, 0);
  const candHardFails = safeCount(candTrial.hardFailCount, 0);

  return `<div class="trial-pane${trialIdx === 0 ? ' is-active' : ''}" data-trial-pane="${trialNum}">
    <div class="diff-grid">
      <section class="variant-col">
        <header class="variant-head">
          <div>
            <span class="variant-eyebrow">BASELINE · TRIAL ${trialNum}/${runsSafe}</span>
            <div class="variant-stats">${baseChecksPassed}/${baseChecksTotal} checks · ${baseHardFails} hard fail(s)</div>
          </div>
          <span class="status-pill ${baseTrial.passed ? 'pill-pass' : 'pill-fail'}">${baseTrial.passed ? 'PASS' : 'FAIL'}</span>
        </header>
        <pre class="output-box">${escapeHtml(baseTrial.output || '')}</pre>
        ${renderVerdictList(baseTrial)}
      </section>
      <section class="variant-col variant-col-candidate">
        <header class="variant-head">
          <div>
            <span class="variant-eyebrow">CANDIDATE · TRIAL ${trialNum}/${runsSafe}</span>
            <div class="variant-stats">${candChecksPassed}/${candChecksTotal} checks · ${candHardFails} hard fail(s)</div>
          </div>
          <span class="status-pill ${candTrial.passed ? 'pill-pass' : 'pill-fail'}">${candTrial.passed ? 'PASS' : 'FAIL'}</span>
        </header>
        <pre class="output-box">${escapeHtml(candTrial.output || '')}</pre>
        ${renderVerdictList(candTrial)}
      </section>
    </div>
    <div class="swap-foot">
      <span><strong>Order-Swapped Judge Audit:</strong> ${escapeHtml(swapText)}</span>
      ${pairwiseText ? `<span class="swap-pair">${escapeHtml(pairwiseText)}</span>` : ''}
    </div>
  </div>`;
}

function renderCaseDrawer(caseItem, index, runs) {
  const runsSafe = Math.max(1, safeInt(runs, 3));
  const subset = caseItem.subset === 'sealed' ? 'sealed' : 'train';
  const basePassK = Boolean(caseItem.baseline?.passK);
  const candPassK = Boolean(caseItem.candidate?.passK);
  const baseTrialsPassed = safeCount(caseItem.baseline?.trialsPassed, 0);
  const candTrialsPassed = safeCount(caseItem.candidate?.trialsPassed, 0);
  const changed = basePassK !== candPassK || baseTrialsPassed !== candTrialsPassed;

  const caseSwapAgreed = (caseItem.swapMeta || []).reduce((acc, s) => acc + safeCount(s?.agreed, 0), 0);
  const caseSwapTotal = (caseItem.swapMeta || []).reduce((acc, s) => acc + safeCount(s?.total, 0), 0);
  const caseSwapRate = caseSwapTotal > 0 ? caseSwapAgreed / caseSwapTotal : 1;

  const trialButtons = Array.from({ length: runsSafe }, (_, i) => {
    const bt = caseItem.baseline?.trials?.[i];
    const ct = caseItem.candidate?.trials?.[i];
    const bDot = bt?.passed ? 'dot-pass' : 'dot-fail';
    const cDot = ct?.passed ? 'dot-pass' : 'dot-fail';
    return `<button type="button" class="trial-tab${i === 0 ? ' is-active' : ''}" data-trial-tab="${i + 1}">
      <span>Trial ${i + 1}</span>
      <span class="trial-dots" title="Baseline vs Candidate"><i class="dot ${bDot}"></i><i class="dot ${cDot}"></i></span>
    </button>`;
  }).join('');

  const trialPanes = Array.from({ length: runsSafe }, (_, i) =>
    renderTrialPane(caseItem, i, runsSafe)
  ).join('');

  const deltaClass =
    candPassK && !basePassK
      ? 'delta-up'
      : !candPassK && basePassK
        ? 'delta-down'
        : 'delta-flat';

  return `<details class="case-drawer" data-subset="${subset}" data-changed="${changed ? '1' : '0'}"${index === 0 ? ' open' : ''}>
    <summary class="case-summary">
      <div class="case-id-block">
        <span class="chevron" aria-hidden="true">▸</span>
        <span class="subset-pill ${subset === 'sealed' ? 'pill-sealed' : 'pill-train'}">${subset === 'sealed' ? 'SEALED' : 'TRAIN'}</span>
        <div class="case-titles">
          <span class="case-title">${escapeHtml(caseItem.title || caseItem.id)}</span>
          <span class="case-slug">${escapeHtml(caseItem.id)}</span>
        </div>
      </div>
      <div class="case-scores">
        <span class="score-chip ${basePassK ? 'chip-pass' : 'chip-fail'}">Base ${baseTrialsPassed}/${runsSafe}</span>
        <span class="score-arrow ${deltaClass}" aria-hidden="true">→</span>
        <span class="score-chip ${candPassK ? 'chip-pass' : 'chip-fail'}">Cand ${candTrialsPassed}/${runsSafe}</span>
        <span class="swap-chip">Swap ${fmtPct(caseSwapRate)}</span>
      </div>
    </summary>
    <div class="case-body">
      <div class="case-input-card">
        <div class="input-label">CASE INPUT</div>
        <pre class="input-pre">${escapeHtml(caseItem.input || '')}</pre>
      </div>
      <div class="trial-bar" role="tablist" aria-label="Trials for ${escapeHtml(caseItem.id)}">
        ${trialButtons}
      </div>
      <div class="trial-panes">
        ${trialPanes}
      </div>
    </div>
  </details>`;
}

function renderShowcaseStrip(benchmarks) {
  if (!Array.isArray(benchmarks) || benchmarks.length === 0) return '';
  const rows = benchmarks
    .map(
      (b) => `<tr>
        <td><strong>${escapeHtml(b.name)}</strong><div class="sub-note">${escapeHtml(b.scope || '')}</div></td>
        <td class="mono">${escapeHtml(b.trainBaseline)} → <strong class="ink-pass">${escapeHtml(b.trainCandidate)}</strong></td>
        <td class="mono ink-pass">${escapeHtml(b.sealedResult)}</td>
        <td><span class="mono">${escapeHtml(b.checkScore || '—')}</span>${b.checkNote ? `<div class="sub-note">${escapeHtml(b.checkNote)}</div>` : ''}</td>
        <td><span class="mono">${escapeHtml(b.swapAgreement || '—')}</span>${b.swapNote ? `<div class="sub-note">${escapeHtml(b.swapNote)}</div>` : ''}</td>
        <td><span class="status-pill ${b.verdict === 'KEEP' ? 'pill-pass' : 'pill-fail'}">${escapeHtml(b.verdict || 'KEEP')}</span>${b.verdictNote ? `<div class="sub-note">${escapeHtml(b.verdictNote)}</div>` : ''}</td>
      </tr>`
    )
    .join('');

  return `<section class="panel showcase-panel">
    <div class="section-head">
      <div>
        <div class="eyebrow">VERIFIED PRODUCTION RUNS</div>
        <h2>Real-World pass^3 Lift Benchmarks (Full 12-Case Runs)</h2>
      </div>
      <span class="section-note">Sanitized production metrics · 0 regressions</span>
    </div>
    <div class="table-wrap">
      <table class="bench-table">
        <thead>
          <tr>
            <th>Skill / Workflow</th>
            <th>Train Runs (Base → Cand)</th>
            <th>Sealed Holdout</th>
            <th>Checks (Train)</th>
            <th>Swap Agreement</th>
            <th>Ratchet</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </section>`;
}

/**
 * Render a standalone, zero-CDN Dark-Editorial HTML Benchmark Report from a results.json ledger.
 */
export function renderHtmlReport(ledger) {
  const runs = Math.max(1, safeInt(ledger?.config?.runs, 3));
  const summary = ledger?.summary || {};
  const rawTrainBase = summary.train?.baseline || summary.overall?.baseline || {};
  const rawTrainCand = summary.train?.candidate || summary.overall?.candidate || {};
  const rawSealedCand = summary.sealed?.candidate || {};
  const rawSwap = summary.swapAgreement || {};
  const rawHardFails = summary.hardFails || {};
  const overfit = summary.overfit || { checked: false, warning: false, message: '' };
  const rawRatchet = summary.ratchet || { verdict: 'REJECT', reason: '', regressionCount: 0 };
  const checks = Array.isArray(ledger?.checks) ? ledger.checks : [];
  const cases = Array.isArray(ledger?.cases) ? ledger.cases : [];

  const trainBase = {
    casesPassed: safeCount(rawTrainBase.casesPassed, 0),
    casesTotal: safeCount(rawTrainBase.casesTotal, 0),
    trialsPassed: safeCount(rawTrainBase.trialsPassed, 0),
    trialsTotal: safeCount(rawTrainBase.trialsTotal, 0),
    pass1Rate: safeRate(rawTrainBase.pass1Rate),
    passKRate: safeRate(rawTrainBase.passKRate),
    hardFailsTotal:
      rawTrainBase.hardFailsTotal !== undefined
        ? safeCount(rawTrainBase.hardFailsTotal, 0)
        : null,
  };

  const trainCand = {
    casesPassed: safeCount(rawTrainCand.casesPassed, 0),
    casesTotal: safeCount(rawTrainCand.casesTotal, 0),
    trialsPassed: safeCount(rawTrainCand.trialsPassed, 0),
    trialsTotal: safeCount(rawTrainCand.trialsTotal, 0),
    pass1Rate: safeRate(rawTrainCand.pass1Rate),
    passKRate: safeRate(rawTrainCand.passKRate),
    hardFailsTotal:
      rawTrainCand.hardFailsTotal !== undefined
        ? safeCount(rawTrainCand.hardFailsTotal, 0)
        : null,
  };

  const sealedCand = {
    casesPassed: safeCount(rawSealedCand.casesPassed, 0),
    casesTotal: safeCount(rawSealedCand.casesTotal, 0),
    trialsPassed: safeCount(rawSealedCand.trialsPassed, 0),
    trialsTotal: safeCount(rawSealedCand.trialsTotal, 0),
    passKRate: safeRate(rawSealedCand.passKRate),
  };

  const swap = {
    agreed: safeCount(rawSwap.agreed, 0),
    total: safeCount(rawSwap.total, 0),
    disagreements: safeCount(rawSwap.disagreements, 0),
    rate: safeRate(rawSwap.rate) ?? 1,
  };

  const hardFails = {
    baseline: safeCount(rawHardFails.baseline, 0),
    candidate: safeCount(rawHardFails.candidate, 0),
    delta: safeInt(rawHardFails.delta, 0),
  };

  const trainBaseHf = trainBase.hardFailsTotal ?? hardFails.baseline;
  const trainCandHf = trainCand.hardFailsTotal ?? hardFails.candidate;

  const overfitDropRate = safeRate(overfit.dropRate);
  const ratchet = {
    verdict: String(rawRatchet.verdict || 'REJECT'),
    reason: String(rawRatchet.reason || ''),
    regressionCount: safeCount(rawRatchet.regressionCount, 0),
  };

  const isKeep = ratchet.verdict === 'KEEP';
  const sealedHasCases = sealedCand.casesTotal > 0;

  const hardFailDeltaClass =
    hardFails.delta < 0 ? 'ink-pass' : hardFails.delta > 0 ? 'ink-fail' : 'ink-muted';

  const checkRowsHtml = checks
    .map((c) => {
      const basePassed = safeCount(c.baselinePassed, 0);
      const baseTotal = safeCount(c.baselineTotal, 0);
      const candPassed = safeCount(c.candidatePassed, 0);
      const candTotal = safeCount(c.candidateTotal, 0);
      const deltaPassed = safeInt(c.deltaPassed, 0);

      const kindPill =
        c.kind === 'deterministic' && c.severity === 'hard_fail'
          ? '<span class="mini-pill v-warn">HARD FAIL</span>'
          : c.kind === 'deterministic'
            ? '<span class="mini-pill v-muted">DET CHECK</span>'
            : '<span class="mini-pill v-muted">BLIND JUDGE</span>';

      const deltaPill = c.regressed
        ? `<span class="mini-pill v-fail">REGRESSION ${fmtSigned(deltaPassed)}</span>`
        : deltaPassed > 0
          ? `<span class="mini-pill v-pass">${fmtSigned(deltaPassed)}</span>`
          : `<span class="mini-pill v-muted">0</span>`;

      return `<div class="check-row${c.regressed ? ' is-regressed' : ''}">
        <div class="check-meta">
          <div class="check-name-line">
            <span class="check-name">${escapeHtml(c.label || c.id)}</span>
            ${kindPill}
          </div>
          <div class="check-slug">${escapeHtml(c.id)}</div>
        </div>
        <div class="check-chart">
          ${renderCheckBarSvg(c)}
        </div>
        <div class="check-nums">
          <div class="check-frac mono">${basePassed}/${baseTotal} → <strong>${candPassed}/${candTotal}</strong></div>
          <div class="check-delta">${deltaPill}</div>
        </div>
      </div>`;
    })
    .join('');

  const drawersHtml = cases.map((c, idx) => renderCaseDrawer(c, idx, runs)).join('');

  let createdStr = '';
  if (ledger?.createdAt) {
    const parsedDate = new Date(ledger.createdAt);
    if (!Number.isNaN(parsedDate.getTime())) {
      createdStr = parsedDate.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
    }
  }

  const overfitBannerHtml = overfit.warning
    ? `<div class="alert-banner alert-warn" role="alert">
        <strong>ANTI-OVERFIT WARNING:</strong> ${escapeHtml(overfit.message)}
      </div>`
    : '';

  const regressionBannerHtml =
    ratchet.regressionCount > 0
      ? `<div class="alert-banner alert-fail" role="alert">
          <strong>RATCHET REJECTED:</strong> ${escapeHtml(ratchet.reason)}
        </div>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(ledger.suiteName || 'pass3-eval')} — pass^${runs} Benchmark Report</title>
  <style>
    :root {
      --bg: #0e0e0f;
      --surface: #151518;
      --surface-2: #1c1c20;
      --border: #28282e;
      --border-soft: rgba(237, 235, 231, 0.08);
      --ink: #EDEBE7;
      --muted: #A19E97;
      --faint: #6E6B65;
      --accent: #F3D438;
      --pass: #5EDB82;
      --fail: #FF6B61;
      --sans: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
      --mono: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace;
    }

    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: var(--sans);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
      overflow-x: hidden;
    }

    .page {
      max-width: 1280px;
      margin: 0 auto;
      padding: 32px 24px 72px;
    }

    .mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }
    .ink-pass { color: var(--pass); }
    .ink-fail { color: var(--fail); }
    .ink-accent { color: var(--accent); }
    .ink-muted { color: var(--muted); }

    /* Masthead */
    .masthead {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: start;
      gap: 24px;
      padding-bottom: 24px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 24px;
    }
    .eyebrow {
      font-family: var(--mono);
      font-size: 11px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--accent);
      margin-bottom: 8px;
    }
    .masthead h1 {
      margin: 0 0 8px;
      font-size: clamp(26px, 3.2vw, 38px);
      line-height: 1.1;
      letter-spacing: -0.025em;
      font-weight: 700;
    }
    .masthead-desc {
      margin: 0 0 14px;
      color: var(--muted);
      max-width: 72ch;
      font-size: 14px;
    }
    .meta-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .meta-tag {
      font-family: var(--mono);
      font-size: 11.5px;
      color: var(--muted);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 4px 9px;
      max-width: 100%;
      overflow-wrap: anywhere;
    }
    .verdict-box {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 8px;
      min-width: 180px;
    }
    .verdict-badge {
      font-family: var(--mono);
      font-size: 15px;
      font-weight: 700;
      letter-spacing: 0.08em;
      padding: 10px 18px;
      border-radius: 10px;
      border: 1px solid transparent;
    }
    .verdict-keep {
      color: var(--pass);
      background: rgba(94, 219, 130, 0.12);
      border-color: rgba(94, 219, 130, 0.35);
    }
    .verdict-reject {
      color: var(--fail);
      background: rgba(255, 107, 97, 0.12);
      border-color: rgba(255, 107, 97, 0.38);
    }
    .verdict-reason {
      font-size: 12.5px;
      color: var(--muted);
      text-align: right;
      max-width: 320px;
    }

    /* Alert Banners */
    .alert-banner {
      padding: 12px 16px;
      border-radius: 10px;
      font-size: 13.5px;
      margin-bottom: 18px;
      border: 1px solid transparent;
    }
    .alert-warn {
      background: rgba(243, 212, 56, 0.11);
      border-color: rgba(243, 212, 56, 0.4);
      color: #F8E57D;
    }
    .alert-fail {
      background: rgba(255, 107, 97, 0.11);
      border-color: rgba(255, 107, 97, 0.4);
      color: #FF9F98;
    }

    /* KPI Strip */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 14px;
      margin-bottom: 24px;
    }
    .kpi-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      min-width: 0;
    }
    .kpi-label {
      font-family: var(--mono);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.09em;
      color: var(--muted);
    }
    .kpi-value {
      font-family: var(--mono);
      font-size: 28px;
      font-weight: 700;
      letter-spacing: -0.02em;
      line-height: 1.15;
      font-variant-numeric: tabular-nums;
    }
    .kpi-sub {
      font-size: 12px;
      color: var(--muted);
      line-height: 1.35;
    }

    /* Panels */
    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 22px 24px;
      margin-bottom: 24px;
    }
    .section-head {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: flex-end;
      gap: 12px;
      margin-bottom: 18px;
      padding-bottom: 14px;
      border-bottom: 1px solid var(--border-soft);
    }
    .section-head h2 {
      margin: 0;
      font-size: 19px;
      letter-spacing: -0.015em;
    }
    .section-note {
      font-family: var(--mono);
      font-size: 12px;
      color: var(--muted);
    }

    /* Legend */
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
      font-family: var(--mono);
      font-size: 11.5px;
      color: var(--muted);
    }
    .legend-item { display: inline-flex; align-items: center; gap: 6px; }
    .swatch { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }

    /* Showcase Table */
    .table-wrap { overflow-x: auto; }
    .bench-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13.5px;
    }
    .bench-table th {
      text-align: left;
      font-family: var(--mono);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--muted);
      padding: 8px 12px 10px 0;
      border-bottom: 1px solid var(--border);
    }
    .bench-table td {
      padding: 12px 12px 12px 0;
      border-bottom: 1px solid var(--border-soft);
      vertical-align: middle;
    }
    .bench-table tr:last-child td { border-bottom: none; }
    .sub-note { font-size: 12px; color: var(--muted); margin-top: 2px; }

    /* Check comparison bars */
    .check-list { display: flex; flex-direction: column; gap: 10px; }
    .check-row {
      display: grid;
      grid-template-columns: minmax(210px, 1.4fr) minmax(160px, 1fr) minmax(130px, 0.7fr);
      gap: 16px;
      align-items: center;
      padding: 12px 14px;
      background: var(--surface-2);
      border: 1px solid var(--border-soft);
      border-radius: 10px;
    }
    .check-row.is-regressed {
      border-color: rgba(255, 107, 97, 0.55);
      background: rgba(255, 107, 97, 0.06);
    }
    .check-name-line {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .check-name { font-weight: 600; font-size: 14px; }
    .check-slug { font-family: var(--mono); font-size: 11.5px; color: var(--faint); margin-top: 2px; }
    .check-nums {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 4px;
    }
    .check-frac { font-size: 13px; color: var(--muted); }
    .check-frac strong { color: var(--ink); }
    .bar-svg { display: block; max-width: 100%; }

    /* Filter Bar */
    .filter-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .filter-btn {
      font-family: var(--mono);
      font-size: 12px;
      color: var(--muted);
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 6px 12px;
      cursor: pointer;
    }
    .filter-btn.is-active {
      color: #0e0e0f;
      background: var(--accent);
      border-color: var(--accent);
      font-weight: 700;
    }

    /* Case Drawers */
    .cases-stack { display: flex; flex-direction: column; gap: 12px; }
    .case-drawer {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow: hidden;
    }
    .case-drawer.is-hidden { display: none; }
    .case-summary {
      list-style: none;
      cursor: pointer;
      padding: 14px 18px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      user-select: none;
    }
    .case-summary::-webkit-details-marker { display: none; }
    .case-drawer[open] .chevron { transform: rotate(90deg); color: var(--accent); }
    .chevron {
      display: inline-block;
      transition: transform 0.15s ease;
      color: var(--muted);
      font-size: 13px;
    }
    .case-id-block {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .case-titles { display: flex; flex-direction: column; min-width: 0; }
    .case-title { font-weight: 600; font-size: 14.5px; }
    .case-slug { font-family: var(--mono); font-size: 11.5px; color: var(--faint); }
    .case-scores {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .subset-pill, .status-pill, .mini-pill, .score-chip, .swap-chip {
      font-family: var(--mono);
      font-size: 11px;
      font-weight: 600;
      border-radius: 6px;
      padding: 3px 8px;
      white-space: nowrap;
    }
    .pill-train { background: rgba(237, 235, 231, 0.08); color: var(--muted); }
    .pill-sealed { background: rgba(243, 212, 56, 0.16); color: var(--accent); border: 1px solid rgba(243, 212, 56, 0.35); }
    .pill-pass, .chip-pass, .v-pass { background: rgba(94, 219, 130, 0.13); color: var(--pass); }
    .pill-fail, .chip-fail, .v-fail { background: rgba(255, 107, 97, 0.13); color: var(--fail); }
    .v-warn { background: rgba(243, 212, 56, 0.15); color: var(--accent); }
    .v-muted { background: rgba(237, 235, 231, 0.07); color: var(--muted); }
    .swap-chip { background: var(--surface); color: var(--muted); border: 1px solid var(--border); }
    .score-arrow { font-family: var(--mono); font-weight: 700; }
    .delta-up { color: var(--pass); }
    .delta-down { color: var(--fail); }
    .delta-flat { color: var(--faint); }

    .case-body {
      padding: 0 18px 18px;
      border-top: 1px solid var(--border-soft);
    }
    .case-input-card {
      margin-top: 14px;
      background: var(--bg);
      border: 1px solid var(--border-soft);
      border-radius: 10px;
      padding: 12px 14px;
    }
    .input-label {
      font-family: var(--mono);
      font-size: 10.5px;
      letter-spacing: 0.1em;
      color: var(--faint);
      margin-bottom: 6px;
    }
    .input-pre, .output-box {
      margin: 0;
      font-family: var(--mono);
      font-size: 12.5px;
      line-height: 1.55;
      color: var(--ink);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }

    /* Trial Tabs */
    .trial-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: 14px 0;
    }
    .trial-tab {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-family: var(--mono);
      font-size: 12px;
      color: var(--muted);
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 6px 12px;
      cursor: pointer;
    }
    .trial-tab.is-active {
      color: var(--ink);
      border-color: var(--accent);
      background: rgba(243, 212, 56, 0.1);
    }
    .trial-dots { display: inline-flex; gap: 4px; }
    .dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
    .dot-pass { background: var(--pass); }
    .dot-fail { background: var(--fail); }

    .trial-pane { display: none; }
    .trial-pane.is-active { display: block; }

    .diff-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 14px;
    }
    .variant-col {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px;
      min-width: 0;
    }
    .variant-col-candidate {
      border-color: rgba(243, 212, 56, 0.25);
    }
    .variant-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 10px;
      margin-bottom: 10px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border-soft);
    }
    .variant-eyebrow {
      font-family: var(--mono);
      font-size: 11px;
      letter-spacing: 0.08em;
      color: var(--accent);
      display: block;
    }
    .variant-stats { font-size: 12px; color: var(--muted); margin-top: 2px; }
    .output-box {
      background: var(--surface);
      border: 1px solid var(--border-soft);
      border-radius: 8px;
      padding: 12px;
      margin-bottom: 12px;
      max-height: 280px;
      overflow-y: auto;
    }

    .verdict-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .verdict-item {
      background: var(--surface);
      border-radius: 8px;
      padding: 9px 11px;
      border-left: 3px solid transparent;
    }
    .verdict-item.v-pass { background: var(--surface); border-left-color: var(--pass); color: var(--ink); }
    .verdict-item.v-fail { background: var(--surface); border-left-color: var(--fail); color: var(--ink); }
    .verdict-top {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
    }
    .verdict-name { font-size: 12.5px; font-weight: 600; }
    .verdict-pills { display: inline-flex; flex-wrap: wrap; gap: 5px; }
    .verdict-meta {
      margin-top: 4px;
      font-size: 11.5px;
      color: var(--muted);
      overflow-wrap: anywhere;
    }

    .swap-foot {
      margin-top: 12px;
      padding: 10px 12px;
      background: var(--bg);
      border: 1px solid var(--border-soft);
      border-radius: 8px;
      font-family: var(--mono);
      font-size: 11.5px;
      color: var(--muted);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 8px;
    }

    .footer {
      margin-top: 32px;
      padding-top: 16px;
      border-top: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 10px;
      font-family: var(--mono);
      font-size: 11.5px;
      color: var(--faint);
    }

    @media (max-width: 1080px) {
      .kpi-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    }
    @media (max-width: 820px) {
      .page { padding: 20px 14px 48px; }
      .masthead { grid-template-columns: 1fr; gap: 16px; }
      .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .verdict-box { align-items: flex-start; }
      .verdict-reason { text-align: left; }
      .check-row { grid-template-columns: 1fr; gap: 10px; }
      .check-nums { flex-direction: row; justify-content: space-between; align-items: center; }
      .diff-grid { grid-template-columns: 1fr; }
    }
    @media (max-width: 480px) {
      .kpi-grid { grid-template-columns: 1fr; }
      .panel { padding: 16px 14px; }
      .case-summary { padding: 12px 14px; }
      .case-body { padding: 0 12px 14px; }
      .kpi-value { font-size: 24px; }
    }
  </style>
</head>
<body>
  <main class="page">
    <header class="masthead">
      <div>
        <div class="eyebrow">PASS^${runs} BENCHMARK REPORT · ZERO-CDN LEDGER</div>
        <h1>${escapeHtml(ledger.suiteName || 'pass3-eval Benchmark')}</h1>
        ${ledger.description ? `<p class="masthead-desc">${escapeHtml(ledger.description)}</p>` : ''}
        <div class="meta-strip">
          <span class="meta-tag">k=${runs} trials/case</span>
          <span class="meta-tag">gen: ${escapeHtml(`${ledger.models?.generation?.adapter || 'mock'}/${ledger.models?.generation?.model || 'default'}`)}</span>
          <span class="meta-tag">judge: ${escapeHtml(`${ledger.models?.judge?.adapter || 'mock'}/${ledger.models?.judge?.model || 'default'}`)}</span>
          ${createdStr ? `<span class="meta-tag">${escapeHtml(createdStr)}</span>` : ''}
          ${ledger.dryRun ? '<span class="meta-tag ink-accent">DRY RUN</span>' : ''}
        </div>
      </div>
      <div class="verdict-box">
        <div class="verdict-badge ${isKeep ? 'verdict-keep' : 'verdict-reject'}">RATCHET: ${escapeHtml(ratchet.verdict)}</div>
        <div class="verdict-reason">${escapeHtml(ratchet.reason)}</div>
      </div>
    </header>

    ${regressionBannerHtml}
    ${overfitBannerHtml}

    <section class="kpi-grid" aria-label="Summary metrics">
      <article class="kpi-card">
        <div class="kpi-label">Train pass^${runs}</div>
        <div class="kpi-value ${trainCand.casesPassed >= trainBase.casesPassed && trainCand.casesPassed > 0 ? 'ink-pass' : 'ink-fail'}">
          ${trainCand.casesPassed}/${trainCand.casesTotal}
        </div>
        <div class="kpi-sub">
          Runs: <span class="mono">${trainBase.trialsPassed}/${trainBase.trialsTotal} → ${trainCand.trialsPassed}/${trainCand.trialsTotal}</span><br />
          pass@1: <span class="mono">${fmtPct(trainBase.pass1Rate)} → ${fmtPct(trainCand.pass1Rate)}</span>
        </div>
      </article>

      <article class="kpi-card">
        <div class="kpi-label">Sealed Holdout pass^${runs}</div>
        <div class="kpi-value ${!sealedHasCases ? 'ink-muted' : overfit.warning ? 'ink-fail' : 'ink-pass'}">
          ${sealedHasCases ? `${sealedCand.casesPassed}/${sealedCand.casesTotal}` : '—'}
        </div>
        <div class="kpi-sub">
          ${
            sealedHasCases
              ? `Runs: <span class="mono">${sealedCand.trialsPassed}/${sealedCand.trialsTotal}</span> (${fmtPct(sealedCand.passKRate)})<br />${
                  overfit.warning
                    ? `<span class="ink-fail">Overfit warning (${overfitDropRate !== null ? `-${(overfitDropRate * 100).toFixed(1)}pp` : '>15% drop'})</span>`
                    : `<span class="ink-pass">Anti-overfit gate passed</span>`
                }`
              : 'No sealed holdout cases in subset'
          }
        </div>
      </article>

      <article class="kpi-card">
        <div class="kpi-label">Swap Agreement</div>
        <div class="kpi-value ${swap.rate >= 0.9 ? 'ink-pass' : 'ink-accent'}">${fmtPct(swap.rate)}</div>
        <div class="kpi-sub">
          <span class="mono">${swap.agreed}/${swap.total}</span> swapped verdicts agreed<br />
          <span class="mono">${swap.disagreements}</span> disagreement(s) → NO
        </div>
      </article>

      <article class="kpi-card">
        <div class="kpi-label">Hard Fails Delta</div>
        <div class="kpi-value ${hardFailDeltaClass}">${fmtSigned(hardFails.delta)}</div>
        <div class="kpi-sub">
          All runs: <span class="mono">${hardFails.baseline} → ${hardFails.candidate}</span><br />
          Train: <span class="mono">${trainBaseHf} → ${trainCandHf}</span>
        </div>
      </article>

      <article class="kpi-card">
        <div class="kpi-label">Ratchet Verdict</div>
        <div class="kpi-value ${isKeep ? 'ink-pass' : 'ink-fail'}">${escapeHtml(ratchet.verdict)}</div>
        <div class="kpi-sub">
          <span class="mono">${ratchet.regressionCount}</span> check regression(s)<br />
          Strict zero-regression gate
        </div>
      </article>
    </section>

    ${renderShowcaseStrip(ledger.benchmarks)}

    <section class="panel" aria-label="Check-by-check comparison">
      <div class="section-head">
        <div>
          <div class="eyebrow">STRICT NON-REGRESSION RATCHET</div>
          <h2>Check-by-Check Breakdown</h2>
        </div>
        <div class="legend">
          <span class="legend-item"><i class="swatch" style="background:#6E6B65"></i>Baseline</span>
          <span class="legend-item"><i class="swatch" style="background:#5EDB82"></i>Candidate Lift</span>
          <span class="legend-item"><i class="swatch" style="background:#F3D438"></i>Tied</span>
          <span class="legend-item"><i class="swatch" style="background:#FF6B61"></i>Regression</span>
        </div>
      </div>
      <div class="check-list">
        ${checkRowsHtml || '<p class="ink-muted">No checks recorded in this run.</p>'}
      </div>
    </section>

    <section class="panel" aria-label="Case-by-case expandable diff drawers">
      <div class="section-head">
        <div>
          <div class="eyebrow">TRIAL-BY-TRIAL AUDIT TRAIL</div>
          <h2>Case Diff Drawers (${cases.length})</h2>
          ${ledger.fixtureSubtitle ? `<div class="sub-note">${escapeHtml(ledger.fixtureSubtitle)}</div>` : ''}
        </div>
        <div class="filter-bar" role="group" aria-label="Filter cases">
          <button type="button" class="filter-btn is-active" data-filter="all">All (${cases.length})</button>
          <button type="button" class="filter-btn" data-filter="train">Train (${cases.filter((c) => c.subset !== 'sealed').length})</button>
          <button type="button" class="filter-btn" data-filter="sealed">Sealed (${cases.filter((c) => c.subset === 'sealed').length})</button>
          <button type="button" class="filter-btn" data-filter="changed">Changed</button>
        </div>
      </div>
      <div class="cases-stack">
        ${drawersHtml}
      </div>
    </section>

    <footer class="footer">
      <span>pass3-eval v${escapeHtml(pkg.version)} · schema ${escapeHtml(ledger.schemaVersion || '1.0.0')}</span>
      <span>Standalone offline HTML · Zero external CDNs · Order-swapped blind judge</span>
    </footer>
  </main>

  <script>
    (function () {
      document.querySelectorAll('.case-drawer').forEach(function (drawer) {
        var tabs = drawer.querySelectorAll('[data-trial-tab]');
        var panes = drawer.querySelectorAll('[data-trial-pane]');
        tabs.forEach(function (tab) {
          tab.addEventListener('click', function () {
            var target = tab.getAttribute('data-trial-tab');
            tabs.forEach(function (t) {
              t.classList.toggle('is-active', t.getAttribute('data-trial-tab') === target);
            });
            panes.forEach(function (p) {
              p.classList.toggle('is-active', p.getAttribute('data-trial-pane') === target);
            });
          });
        });
      });

      var filterButtons = document.querySelectorAll('[data-filter]');
      var drawers = document.querySelectorAll('.case-drawer');
      filterButtons.forEach(function (btn) {
        btn.addEventListener('click', function () {
          var mode = btn.getAttribute('data-filter');
          filterButtons.forEach(function (b) {
            b.classList.toggle('is-active', b === btn);
          });
          drawers.forEach(function (d) {
            var subset = d.getAttribute('data-subset');
            var changed = d.getAttribute('data-changed') === '1';
            var show =
              mode === 'all' ||
              (mode === 'train' && subset === 'train') ||
              (mode === 'sealed' && subset === 'sealed') ||
              (mode === 'changed' && changed);
            d.classList.toggle('is-hidden', !show);
          });
        });
      });
    })();
  </script>
</body>
</html>
`;
}

function escapeMdCell(value) {
  return String(value ?? '')
    .replaceAll('\r\n', ' ')
    .replaceAll('\n', ' ')
    .replaceAll('|', '\\|')
    .replace(/<(?=[a-z/!])/gi, '&lt;')
    .trim();
}

function escapeMdCode(value) {
  return escapeMdCell(value).replaceAll('`', "'");
}

/**
 * Render a compact, GitHub Actions / PR-comment friendly Markdown summary from a results.json ledger.
 */
export function renderMarkdownReport(ledger) {
  const runs = Math.max(1, safeInt(ledger?.config?.runs, 3));
  const summary = ledger?.summary || {};
  const rawTrainBase = summary.train?.baseline || summary.overall?.baseline || {};
  const rawTrainCand = summary.train?.candidate || summary.overall?.candidate || {};
  const rawSealedCand = summary.sealed?.candidate || {};
  const rawSwap = summary.swapAgreement || {};
  const rawHardFails = summary.hardFails || {};
  const overfit = summary.overfit || { checked: false, warning: false, message: '' };
  const ratchet = summary.ratchet || { verdict: 'REJECT', reason: '', regressionCount: 0, regressions: [] };
  const checks = Array.isArray(ledger?.checks) ? ledger.checks : [];
  const cases = Array.isArray(ledger?.cases) ? ledger.cases : [];

  const trainBase = {
    casesPassed: safeCount(rawTrainBase.casesPassed, 0),
    casesTotal: safeCount(rawTrainBase.casesTotal, 0),
    trialsPassed: safeCount(rawTrainBase.trialsPassed, 0),
    trialsTotal: safeCount(rawTrainBase.trialsTotal, 0),
    pass1Rate: safeRate(rawTrainBase.pass1Rate),
    hardFailsTotal:
      rawTrainBase.hardFailsTotal !== undefined
        ? safeCount(rawTrainBase.hardFailsTotal, 0)
        : null,
  };

  const trainCand = {
    casesPassed: safeCount(rawTrainCand.casesPassed, 0),
    casesTotal: safeCount(rawTrainCand.casesTotal, 0),
    trialsPassed: safeCount(rawTrainCand.trialsPassed, 0),
    trialsTotal: safeCount(rawTrainCand.trialsTotal, 0),
    pass1Rate: safeRate(rawTrainCand.pass1Rate),
    passKRate: safeRate(rawTrainCand.passKRate),
    hardFailsTotal:
      rawTrainCand.hardFailsTotal !== undefined
        ? safeCount(rawTrainCand.hardFailsTotal, 0)
        : null,
  };

  const sealedCand = {
    casesPassed: safeCount(rawSealedCand.casesPassed, 0),
    casesTotal: safeCount(rawSealedCand.casesTotal, 0),
    trialsPassed: safeCount(rawSealedCand.trialsPassed, 0),
    trialsTotal: safeCount(rawSealedCand.trialsTotal, 0),
    passKRate: safeRate(rawSealedCand.passKRate),
  };

  const swap = {
    agreed: safeCount(rawSwap.agreed, 0),
    total: safeCount(rawSwap.total, 0),
    disagreements: safeCount(rawSwap.disagreements, 0),
    rate: safeRate(rawSwap.rate) ?? 1,
  };

  const hardFails = {
    baseline: safeCount(rawHardFails.baseline, 0),
    candidate: safeCount(rawHardFails.candidate, 0),
    delta: safeInt(rawHardFails.delta, 0),
  };

  const trainBaseHf = trainBase.hardFailsTotal ?? hardFails.baseline;
  const trainCandHf = trainCand.hardFailsTotal ?? hardFails.candidate;

  const isKeep = ratchet.verdict === 'KEEP';
  const verdictBadge = isKeep ? '✅ **KEEP**' : '❌ **REJECT**';
  const sealedHasCases = sealedCand.casesTotal > 0;
  const regressedChecks = checks.filter((c) => c.regressed);
  const regressionCount = Math.max(safeCount(ratchet.regressionCount, 0), regressedChecks.length);

  const genModel = `${ledger?.models?.generation?.adapter || 'mock'}/${ledger?.models?.generation?.model || 'default'}`;
  const judgeModel = `${ledger?.models?.judge?.adapter || 'mock'}/${ledger?.models?.judge?.model || 'default'}`;

  const lines = [
    `## pass3-eval · ${escapeMdCell(ledger?.suiteName || 'pass3-eval Benchmark')} — ${verdictBadge}`,
    '',
    `\`k=${runs}\` · Gen: \`${escapeMdCode(genModel)}\` · Judge: \`${escapeMdCode(judgeModel)}\`${ledger?.dryRun ? ' · `DRY RUN`' : ''}`,
    '',
  ];

  const overfitDropRate = safeRate(overfit.dropRate);
  if (overfit.warning) {
    const thresholdPct = Math.round(safeNumber(overfit.threshold, 0.15) * 100);
    const dropText =
      overfitDropRate !== null
        ? ` (${(overfitDropRate * 100).toFixed(1)}pp drop > ${thresholdPct}pp threshold)`
        : '';
    lines.push(
      '> [!WARNING]',
      `> **Anti-Overfit Gate Triggered (\`sealed.txt\`):** ${escapeMdCell(
        overfit.message || `Sealed holdout pass^${runs} dropped more than ${thresholdPct}% below train.`
      )}${dropText}`,
      ''
    );
  }

  if (regressionCount > 0) {
    const names =
      regressedChecks.length > 0
        ? regressedChecks
            .map(
              (c) =>
                `\`${escapeMdCode(c.id)}\` (${safeCount(c.baselinePassed, 0)}/${safeCount(c.baselineTotal, 0)} → ${safeCount(c.candidatePassed, 0)}/${safeCount(c.candidateTotal, 0)}, ${fmtSigned(c.deltaPassed)})`
            )
            .join(', ')
        : escapeMdCell(ratchet.reason);
    lines.push(
      '> [!CAUTION]',
      `> **Strict Ratchet Regression (${regressionCount}):** ${names}`,
      ''
    );
  } else if (!isKeep) {
    lines.push(
      '> [!CAUTION]',
      `> **Ratchet Rejected:** ${escapeMdCell(ratchet.reason || 'Candidate did not beat baseline.')}`,
      ''
    );
  }

  const trainCell = `${trainCand.casesPassed}/${trainCand.casesTotal} (${fmtPct(trainCand.passKRate)})`;
  const trainDetails = `Base ${trainBase.casesPassed}/${trainBase.casesTotal} · Runs \`${trainBase.trialsPassed}/${trainBase.trialsTotal} → ${trainCand.trialsPassed}/${trainCand.trialsTotal}\` · pass@1 \`${fmtPct(trainBase.pass1Rate)} → ${fmtPct(trainCand.pass1Rate)}\``;

  const sealedCell = sealedHasCases
    ? `${sealedCand.casesPassed}/${sealedCand.casesTotal} (${fmtPct(sealedCand.passKRate)})`
    : '—';
  const sealedDetails = sealedHasCases
    ? `Runs \`${sealedCand.trialsPassed}/${sealedCand.trialsTotal}\` · ${
        overfit.warning
          ? `⚠️ Overfit warning (${overfitDropRate !== null ? `-${(overfitDropRate * 100).toFixed(1)}pp` : '>15% drop'})`
          : 'Anti-overfit gate passed'
      }`
    : 'No sealed holdout cases in subset';

  const swapCell = fmtPct(swap.rate);
  const swapDetails = `\`${swap.agreed}/${swap.total}\` agreed · \`${swap.disagreements}\` disagreement(s) → \`NO\``;

  const hfCell = `\`${fmtSigned(hardFails.delta)}\``;
  const hfDetails = `All runs \`${hardFails.baseline} → ${hardFails.candidate}\` · Train \`${trainBaseHf} → ${trainCandHf}\``;

  const ratchetDetails = escapeMdCell(ratchet.reason || `${regressionCount} check regression(s)`);

  lines.push(
    '| Metric | Result | Details |',
    '|---|---|---|',
    `| **Ratchet Verdict** | ${verdictBadge} | ${ratchetDetails} |`,
    `| **Train \`pass^${runs}\`** | \`${trainCell}\` | ${trainDetails} |`,
    `| **Sealed Holdout \`pass^${runs}\`** | \`${sealedCell}\` | ${sealedDetails} |`,
    `| **Swap Agreement** | \`${swapCell}\` | ${swapDetails} |`,
    `| **Hard Fails Delta** | ${hfCell} | ${hfDetails} |`,
    ''
  );

  if (checks.length > 0) {
    lines.push(
      '### Check-by-Check Delta',
      '',
      '| Check | Kind | Baseline | Candidate | Delta | Status |',
      '|---|---|---:|---:|---:|---|'
    );
    for (const c of checks) {
      const basePassed = safeCount(c.baselinePassed, 0);
      const baseTotal = safeCount(c.baselineTotal, 0);
      const candPassed = safeCount(c.candidatePassed, 0);
      const candTotal = safeCount(c.candidateTotal, 0);
      const deltaPassed = safeInt(c.deltaPassed, 0);
      const kindLabel =
        c.kind === 'deterministic' && c.severity === 'hard_fail'
          ? 'hard_fail'
          : c.kind === 'deterministic'
            ? 'det_check'
            : 'blind_judge';
      const statusLabel = c.regressed
        ? '❌ REGRESSION'
        : deltaPassed > 0
          ? '✅ LIFT'
          : '➖ TIED';
      lines.push(
        `| ${escapeMdCell(c.label || c.id)} (\`${escapeMdCode(c.id)}\`) | \`${kindLabel}\` | \`${basePassed}/${baseTotal}\` (${fmtPct(c.baselineRate)}) | \`${candPassed}/${candTotal}\` (${fmtPct(c.candidateRate)}) | \`${fmtSigned(deltaPassed)}\` | ${statusLabel} |`
      );
    }
    lines.push('');
  }

  if (cases.length > 0) {
    const trainCount = cases.filter((c) => c.subset !== 'sealed').length;
    const sealedCount = cases.filter((c) => c.subset === 'sealed').length;
    lines.push(
      `<details>`,
      `<summary>Case-by-case summary (${cases.length} cases: ${trainCount} train, ${sealedCount} sealed)</summary>`,
      '',
      '| Subset | Case | Baseline | Candidate | Swap Agreement |',
      '|---|---|---:|---:|---:|'
    );
    for (const item of cases) {
      const subsetLabel = item.subset === 'sealed' ? '`SEALED`' : '`TRAIN`';
      const bTrials = `${safeCount(item.baseline?.trialsPassed, 0)}/${runs}`;
      const cTrials = `${safeCount(item.candidate?.trialsPassed, 0)}/${runs}`;
      const cIcon = item.candidate?.passK ? '✅' : '❌';
      const agreed = (item.swapMeta || []).reduce((acc, s) => acc + safeCount(s?.agreed, 0), 0);
      const total = (item.swapMeta || []).reduce((acc, s) => acc + safeCount(s?.total, 0), 0);
      const swapStr = total > 0 ? fmtPct(agreed / total) : '—';
      lines.push(
        `| ${subsetLabel} | ${escapeMdCell(item.title || item.id)} (\`${escapeMdCode(item.id)}\`) | \`${bTrials}\` | ${cIcon} \`${cTrials}\` | \`${swapStr}\` |`
      );
    }
    lines.push('', '</details>', '');
  }

  lines.push(
    `_pass3-eval v${escapeMdCell(pkg.version)} · schema ${escapeMdCell(ledger?.schemaVersion || '1.0.0')} · strict zero-regression ratchet_`,
    ''
  );

  return lines.join('\n');
}

/**
 * Read a results.json file and write a standalone HTML or GitHub Actions Markdown report.
 */
export function generateReportFile(resultsPath, outPath, options = {}) {
  const formatRaw = String(options.format || 'html').toLowerCase();
  if (!['html', 'markdown', 'md'].includes(formatRaw)) {
    throw new Error(`Unsupported report format "${options.format}". Expected "html" or "markdown".`);
  }

  const absResults = resolve(resultsPath);
  const ledger = JSON.parse(readFileSync(absResults, 'utf8'));

  if (formatRaw === 'markdown' || formatRaw === 'md') {
    const markdown = renderMarkdownReport(ledger);
    const targetOut = resolve(outPath || absResults.replace(/\.json$/i, '') + '.summary.md');
    mkdirSync(resolve(targetOut, '..'), { recursive: true });
    writeFileSync(targetOut, markdown, 'utf8');
    return { outPath: targetOut, format: 'markdown', content: markdown, markdown, ledger };
  }

  const html = renderHtmlReport(ledger);
  const targetOut = resolve(outPath || absResults.replace(/\.json$/i, '') + '.report.html');
  mkdirSync(resolve(targetOut, '..'), { recursive: true });
  writeFileSync(targetOut, html, 'utf8');
  return { outPath: targetOut, format: 'html', content: html, html, ledger };
}
