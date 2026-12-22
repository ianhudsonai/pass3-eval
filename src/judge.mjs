/**
 * Order-swapped blind LLM judge.
 *
 * Runs two independent passes:
 *   Pass A: Response A = baseline,  Response B = candidate
 *   Pass B: Response A = candidate, Response B = baseline
 *
 * Anti-position-bias rule:
 *   For every (variant, checkId), BOTH Pass A and Pass B must agree on YES.
 *   ANY disagreement between Pass A and Pass B automatically resolves to NO!
 */

const JUDGE_SYSTEM_PROMPT = [
  'You are a strict, impartial blind evaluator comparing two anonymous outputs (Response A and Response B).',
  'Score every binary check independently for Response A and Response B.',
  'Be conservative: if evidence is missing or ambiguous, mark pass=false.',
  'Return ONLY valid JSON with the exact schema requested. No markdown prose outside JSON.',
].join('\n');

export function buildJudgePrompt({
  caseInput,
  reference = '',
  rubric = '',
  checks = [],
  responseA,
  responseB,
}) {
  const compactChecks = checks.map((c) => ({
    id: c.id,
    label: c.label || c.id,
    description: c.description || c.label || c.id,
  }));

  const sections = [
    'Evaluate Response A and Response B against each binary check below.',
    '',
    '<<<TASK_INPUT>>>',
    String(caseInput || '').trim(),
    '<<<END_TASK_INPUT>>>',
  ];

  if (reference && String(reference).trim()) {
    sections.push('', '<<<REFERENCE_ANSWER>>>', String(reference).trim(), '<<<END_REFERENCE_ANSWER>>>');
  }

  if (rubric && String(rubric).trim()) {
    sections.push('', '<<<RUBRIC>>>', String(rubric).trim(), '<<<END_RUBRIC>>>');
  }

  sections.push(
    '',
    '<<<CHECKS_JSON>>>',
    JSON.stringify(compactChecks, null, 2),
    '<<<END_CHECKS_JSON>>>',
    '',
    '<<<RESPONSE_A>>>',
    String(responseA || '').trim(),
    '<<<END_RESPONSE_A>>>',
    '',
    '<<<RESPONSE_B>>>',
    String(responseB || '').trim(),
    '<<<END_RESPONSE_B>>>',
    '',
    'Respond with JSON ONLY matching this exact structure:',
    '{',
    '  "responseA": { "<check_id>": { "pass": true, "quote": "short verbatim evidence" } },',
    '  "responseB": { "<check_id>": { "pass": false, "quote": "short verbatim evidence" } },',
    '  "winner": "A" | "B" | "TIE"',
    '}'
  );

  return sections.join('\n');
}

/**
 * Extract JSON object from raw judge output (supports plain JSON or ```json fenced blocks).
 */
export function parseJudgeJson(rawText, checks = []) {
  const text = String(rawText || '').trim();
  let parsed = null;

  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidates = [];
  if (fenceMatch) candidates.push(fenceMatch[1].trim());
  candidates.push(text);

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1));
  }

  for (const snippet of candidates) {
    try {
      const obj = JSON.parse(snippet);
      if (obj && typeof obj === 'object') {
        parsed = obj;
        break;
      }
    } catch {
      // try next candidate
    }
  }

  if (!parsed) {
    return {
      parseError: true,
      responseA: buildFallbackVerdicts(checks, 'Malformed judge JSON — failed closed'),
      responseB: buildFallbackVerdicts(checks, 'Malformed judge JSON — failed closed'),
      winner: 'TIE',
    };
  }

  return {
    parseError: false,
    responseA: normalizeSideVerdicts(parsed.responseA, checks),
    responseB: normalizeSideVerdicts(parsed.responseB, checks),
    winner: ['A', 'B', 'TIE'].includes(parsed.winner) ? parsed.winner : 'TIE',
  };
}

function buildFallbackVerdicts(checks, reason) {
  const out = {};
  for (const c of checks) {
    out[c.id] = { pass: false, quote: reason };
  }
  return out;
}

function normalizeSideVerdicts(rawSide, checks) {
  const out = {};
  const side = rawSide && typeof rawSide === 'object' ? rawSide : {};
  for (const c of checks) {
    const entry = side[c.id];
    if (typeof entry === 'boolean') {
      out[c.id] = { pass: entry, quote: '' };
    } else if (entry && typeof entry === 'object') {
      out[c.id] = {
        pass: entry.pass === true || String(entry.pass).toLowerCase() === 'yes',
        quote: typeof entry.quote === 'string' ? entry.quote.slice(0, 220) : '',
      };
    } else {
      out[c.id] = { pass: false, quote: 'Missing check verdict — failed closed' };
    }
  }
  return out;
}

/**
 * Run order-swapped blind judging on a single (baseline, candidate) pair.
 */
export async function runOrderSwappedJudge({
  adapter,
  caseId = 'case',
  trial = 1,
  caseInput,
  reference = '',
  rubric = '',
  checks = [],
  baselineOutput,
  candidateOutput,
}) {
  if (!checks || checks.length === 0) {
    return {
      baseline: {},
      candidate: {},
      swapAgreement: {
        agreed: 0,
        total: 0,
        disagreements: 0,
        rate: 1,
      },
      pairwise: {
        passAWinner: 'TIE',
        passBWinner: 'TIE',
        resolvedWinner: 'TIE',
        agreed: true,
      },
      parseErrors: 0,
    };
  }

  const promptPassA = buildJudgePrompt({
    caseInput,
    reference,
    rubric,
    checks,
    responseA: baselineOutput,
    responseB: candidateOutput,
  });

  const promptPassB = buildJudgePrompt({
    caseInput,
    reference,
    rubric,
    checks,
    responseA: candidateOutput,
    responseB: baselineOutput,
  });

  const [resA, resB] = await Promise.all([
    adapter.generate({
      role: 'judge',
      system: JUDGE_SYSTEM_PROMPT,
      prompt: promptPassA,
      temperature: 0,
      meta: { caseId, trial, pass: 'A' },
    }),
    adapter.generate({
      role: 'judge',
      system: JUDGE_SYSTEM_PROMPT,
      prompt: promptPassB,
      temperature: 0,
      meta: { caseId, trial, pass: 'B' },
    }),
  ]);

  const passA = parseJudgeJson(resA.text, checks);
  const passB = parseJudgeJson(resB.text, checks);

  const baselineResolved = {};
  const candidateResolved = {};
  let agreed = 0;
  let total = 0;
  let disagreements = 0;

  for (const check of checks) {
    // Baseline was Response A in Pass A, and Response B in Pass B
    const bPassA = passA.responseA[check.id];
    const bPassB = passB.responseB[check.id];
    const bAgreed = bPassA.pass === bPassB.pass;
    const bFinalPass = bAgreed ? bPassA.pass : false; // ANY disagreement => NO
    total += 1;
    if (bAgreed) agreed += 1;
    else disagreements += 1;

    baselineResolved[check.id] = {
      id: check.id,
      label: check.label || check.id,
      pass: bFinalPass,
      passA: bPassA.pass,
      passB: bPassB.pass,
      agreed: bAgreed,
      disagreement: !bAgreed,
      quoteA: bPassA.quote,
      quoteB: bPassB.quote,
      quote: bAgreed
        ? bPassA.quote || bPassB.quote
        : `Swap disagreement (Pass A: ${bPassA.pass ? 'YES' : 'NO'}, Pass B: ${bPassB.pass ? 'YES' : 'NO'}) → resolved NO`,
    };

    // Candidate was Response B in Pass A, and Response A in Pass B
    const cPassA = passA.responseB[check.id];
    const cPassB = passB.responseA[check.id];
    const cAgreed = cPassA.pass === cPassB.pass;
    const cFinalPass = cAgreed ? cPassA.pass : false; // ANY disagreement => NO
    total += 1;
    if (cAgreed) agreed += 1;
    else disagreements += 1;

    candidateResolved[check.id] = {
      id: check.id,
      label: check.label || check.id,
      pass: cFinalPass,
      passA: cPassA.pass,
      passB: cPassB.pass,
      agreed: cAgreed,
      disagreement: !cAgreed,
      quoteA: cPassA.quote,
      quoteB: cPassB.quote,
      quote: cAgreed
        ? cPassA.quote || cPassB.quote
        : `Swap disagreement (Pass A: ${cPassA.pass ? 'YES' : 'NO'}, Pass B: ${cPassB.pass ? 'YES' : 'NO'}) → resolved NO`,
    };
  }

  // Pairwise winner mapping: Pass A (A=baseline, B=candidate), Pass B (A=candidate, B=baseline)
  const winnerFromPassA =
    passA.winner === 'A' ? 'baseline' : passA.winner === 'B' ? 'candidate' : 'TIE';
  const winnerFromPassB =
    passB.winner === 'A' ? 'candidate' : passB.winner === 'B' ? 'baseline' : 'TIE';
  const pairwiseAgreed = winnerFromPassA === winnerFromPassB;
  const resolvedWinner = pairwiseAgreed ? winnerFromPassA : 'TIE';

  return {
    baseline: baselineResolved,
    candidate: candidateResolved,
    swapAgreement: {
      agreed,
      total,
      disagreements,
      rate: total > 0 ? agreed / total : 1,
    },
    pairwise: {
      passAWinner: winnerFromPassA,
      passBWinner: winnerFromPassB,
      resolvedWinner,
      agreed: pairwiseAgreed,
    },
    parseErrors: (passA.parseError ? 1 : 0) + (passB.parseError ? 1 : 0),
  };
}
