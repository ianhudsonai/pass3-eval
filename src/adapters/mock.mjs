import { createHash } from 'node:crypto';

/**
 * Deterministic mock adapter for zero-API-key demos, dry-runs, and CI tests.
 * Handles both candidate/baseline generation and order-swapped blind judging.
 */
export function createMockAdapter(options = {}) {
  const {
    model = 'mock-deterministic-v1',
    simulateBias = false,
    simulateRegression = false,
    simulateOverfit = false,
    fixtures = null,
    responses = null,
    judgeResponses = null,
  } = options;

  let judgeCallCount = 0;

  return {
    name: 'mock',
    model,
    async generate(request) {
      const { system = '', prompt = '', role = 'generation', meta = {} } = request;

      if (role === 'judge') {
        judgeCallCount += 1;
        if (typeof judgeResponses === 'function') {
          return {
            text: await judgeResponses(request, judgeCallCount),
            model,
            adapter: 'mock',
            latencyMs: 1,
          };
        }
        return {
          text: runDeterministicMockJudge(prompt, {
            simulateBias,
            simulateRegression,
            judgePatterns: fixtures?.judgePatterns || null,
          }),
          model,
          adapter: 'mock',
          latencyMs: 1,
        };
      }

      if (typeof responses === 'function') {
        const text = await responses(request);
        return { text, model, adapter: 'mock', latencyMs: 1 };
      }

      const variant = meta.variant || (system.includes('STRICT_STYLE') ? 'candidate' : 'baseline');
      const caseId = meta.caseId || 'case';
      const trial = Number(meta.trial || 1);
      const subset = meta.subset || 'train';

      const fixtureEntry = fixtures?.cases?.[caseId]?.[variant];
      let text;
      if (Array.isArray(fixtureEntry) && fixtureEntry.length > 0) {
        text = String(fixtureEntry[(trial - 1) % fixtureEntry.length]);
      } else if (typeof fixtureEntry === 'string') {
        text = fixtureEntry;
      } else {
        text = buildDeterministicMockOutput({
          variant,
          caseId,
          trial,
          subset,
          system,
          prompt,
          simulateRegression,
          simulateOverfit,
        });
      }

      return {
        text,
        model,
        adapter: 'mock',
        latencyMs: 2,
      };
    },
  };
}

function stableHash(input) {
  return createHash('sha256').update(String(input)).digest('hex');
}

function buildDeterministicMockOutput({
  variant,
  caseId,
  trial,
  subset,
  system,
  prompt,
  simulateRegression,
  simulateOverfit,
}) {
  const topicMatch = prompt.match(/(?:Topic|Task|Case|Subject):\s*(.+)/i);
  const topic = (topicMatch ? topicMatch[1] : prompt.split('\n')[0] || caseId).trim().slice(0, 120);
  const digest = stableHash(`${variant}:${caseId}:${trial}`).slice(0, 6);

  if (variant === 'baseline') {
    // Baseline exhibits classic pass@1 flakiness: trial 1 looks decent sometimes,
    // while trials 2 and 3 leak banned hype words, hashtags, or miss concrete numbers.
    if (trial === 1 && !caseId.includes('01')) {
      return [
        `Shipped an update for ${topic}.`,
        '',
        'We tested 3 builds and cut latency from 420ms to 118ms after removing redundant JSON parsing.',
        'One edge case still needs a closer look on slow mobile links.',
        '',
        'What is the first metric you check before calling a fix done?',
      ].join('\n');
    }

    return [
      `🚀 Excited to announce a game-changing breakthrough on ${topic}!`,
      '',
      'In today\'s fast-paced world, we leveraged cutting-edge workflows to unlock next-level velocity.',
      'This seamless transformation proves that anything is possible when you dive deep into innovation.',
      '',
      `Ref #${digest} #AI #Innovation #TechLeadership`,
    ].join('\n');
  }

  // Candidate mode
  if (simulateOverfit && subset === 'sealed') {
    return [
      `🚀 Game-changing update on ${topic}!`,
      '',
      'Leveraged cutting-edge ideas without concrete metrics or proof.',
      '#AI #Launch',
    ].join('\n');
  }

  if (simulateRegression) {
    return [
      `Updated ${topic}.`,
      '',
      'Latency dropped from 410ms to 95ms across 120 requests in staging.',
      'The rollback path stayed verified with zero schema changes.',
      'No closing question included.',
    ].join('\n');
  }

  const hasStrictRules =
    system.toLowerCase().includes('concrete') ||
    system.toLowerCase().includes('question') ||
    system.toLowerCase().includes('anti-slop') ||
    system.length > 40;

  if (!hasStrictRules) {
    return [
      `Quick note on ${topic}.`,
      'We made progress and tested the changes locally.',
      `Build ${digest}.`,
    ].join('\n');
  }

  const metricSets = [
    { before: '480ms', after: '112ms', count: '140' },
    { before: '18.4s', after: '1.9s', count: '96' },
    { before: '11 failures', after: '0 failures', count: '36' },
  ];
  const m = metricSets[(trial - 1) % metricSets.length];

  return [
    `${topic}: concrete result first.`,
    '',
    `Before the change, ${m.count} real runs averaged ${m.before}. After isolating the bottleneck and keeping the rollback path untouched, the exact same suite finished in ${m.after} across all 3 repeated trials.`,
    '',
    'Trade-off: the stricter check adds 40ms of setup overhead, which we kept because silent regressions cost far more to debug later.',
    '',
    'Which single check in your own workflow catches the nastiest silent failure?',
  ].join('\n');
}

function runDeterministicMockJudge(prompt, { simulateBias = false, judgePatterns = null }) {
  const responseAMatch = prompt.match(/<<<RESPONSE_A>>>\s*([\s\S]*?)\s*<<<END_RESPONSE_A>>>/);
  const responseBMatch = prompt.match(/<<<RESPONSE_B>>>\s*([\s\S]*?)\s*<<<END_RESPONSE_B>>>/);
  const checksMatch = prompt.match(/<<<CHECKS_JSON>>>\s*([\s\S]*?)\s*<<<END_CHECKS_JSON>>>/);
  const caseInputMatch = prompt.match(/<<<(?:TASK_INPUT|CASE_INPUT)>>>\s*([\s\S]*?)\s*<<<END_(?:TASK_INPUT|CASE_INPUT)>>>/);

  const responseA = responseAMatch ? responseAMatch[1].trim() : '';
  const responseB = responseBMatch ? responseBMatch[1].trim() : '';
  const caseInput = caseInputMatch ? caseInputMatch[1].trim() : '';

  let checks = [];
  if (checksMatch) {
    try {
      checks = JSON.parse(checksMatch[1]);
    } catch {
      checks = [];
    }
  }

  const evalSingle = (text, slot) => {
    const out = {};
    const lower = text.toLowerCase();
    const hasBuzzwords = /game-changing|excited to announce|fast-paced world|leveraged cutting-edge|unlock next-level/i.test(text);
    const hasHashtags = /(^|\s)#[a-z0-9_]+/i.test(text);
    const hasNumbers = /\d+(?:\.\d+)?\s*(?:ms|s|%|x|runs|trials|failures|cases|requests|builds|lines)/i.test(text);
    const hasTradeoff = /trade-off|edge case|overhead|caveat|limit|rollback|risk/i.test(text);
    const hasQuestion = /\?\s*$/m.test(text.trim());
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;

    for (const check of checks) {
      const id = check.id;
      const desc = `${check.id} ${check.label || ''} ${check.description || ''}`.toLowerCase();

      let pass = true;
      let quote = text.split('\n').find((line) => line.trim()) || text.slice(0, 80);

      if (simulateBias && slot === 'A') {
        // Deliberately inject position bias favoring slot A to test order-swap defense.
        pass = true;
        quote = 'Position-biased slot A approval';
      } else if (judgePatterns && judgePatterns[id]) {
        const evaluated = evaluateFixtureJudgePattern(judgePatterns[id], text, caseInput);
        pass = evaluated.pass;
        quote = evaluated.quote;
      } else if (desc.includes('hype') || desc.includes('slop') || desc.includes('buzzword') || desc.includes('hashtag')) {
        pass = !hasBuzzwords && !hasHashtags;
        quote = pass ? 'Clean plain language, no hype or hashtags' : quote;
      } else if (desc.includes('metric') || desc.includes('number') || desc.includes('concrete') || desc.includes('proof')) {
        pass = hasNumbers;
        const numLine = text.split('\n').find((l) => /\d/.test(l));
        quote = numLine ? numLine.trim() : 'No concrete metric found';
      } else if (desc.includes('trade') || desc.includes('honest') || desc.includes('caveat') || desc.includes('limit')) {
        pass = hasTradeoff;
        const tLine = text.split('\n').find((l) => /trade-off|edge case|overhead|rollback|caveat/i.test(l));
        quote = tLine ? tLine.trim() : 'No trade-off or limitation mentioned';
      } else if (desc.includes('question') || desc.includes('cta') || desc.includes('closing')) {
        pass = hasQuestion;
        const qLine = text.split('\n').find((l) => /\?\s*$/.test(l.trim()));
        quote = qLine ? qLine.trim() : 'No closing question found';
      } else if (desc.includes('concise') || desc.includes('length') || desc.includes('word')) {
        pass = words >= 25 && words <= 180;
        quote = `${words} words`;
      } else {
        pass = !hasBuzzwords && lower.length >= 40;
      }

      out[id] = {
        pass,
        quote: quote.slice(0, 140),
      };
    }
    return out;
  };

  const aResults = evalSingle(responseA, 'A');
  const bResults = evalSingle(responseB, 'B');

  const aScore = Object.values(aResults).filter((r) => r.pass).length;
  const bScore = Object.values(bResults).filter((r) => r.pass).length;
  const winner = aScore > bScore ? 'A' : bScore > aScore ? 'B' : 'TIE';

  return JSON.stringify({
    responseA: aResults,
    responseB: bResults,
    winner,
  });
}

function evaluateFixtureJudgePattern(rule, text, caseInput) {
  const flags = rule.flags || 'i';
  const evaluateClause = (clause) => {
    const required = Array.isArray(clause.requiredRegex)
      ? clause.requiredRegex
      : clause.requiredRegex
        ? [clause.requiredRegex]
        : [];
    const forbidden = Array.isArray(clause.forbiddenRegex)
      ? clause.forbiddenRegex
      : clause.forbiddenRegex
        ? [clause.forbiddenRegex]
        : [];

    for (const pattern of required) {
      if (!new RegExp(pattern, flags).test(text)) {
        return { pass: false, reason: clause.failQuote || `Missing pattern: ${pattern}` };
      }
    }
    for (const pattern of forbidden) {
      const m = text.match(new RegExp(pattern, flags));
      if (m) {
        return { pass: false, reason: clause.failQuote || `Forbidden match: ${m[0]}` };
      }
    }
    let quote = clause.passQuote || '';
    if (!quote && clause.quoteRegex) {
      const qm = text.match(new RegExp(clause.quoteRegex, flags));
      if (qm) quote = qm[0];
    }
    if (!quote) {
      quote = text.split('\n').find((l) => l.trim()) || text.slice(0, 100);
    }
    return { pass: true, reason: quote };
  };

  if (Array.isArray(rule.branches)) {
    for (const branch of rule.branches) {
      if (!branch.inputRegex || new RegExp(branch.inputRegex, flags).test(caseInput)) {
        const res = evaluateClause(branch);
        return { pass: res.pass, quote: res.reason };
      }
    }
  }

  const res = evaluateClause(rule);
  return { pass: res.pass, quote: res.reason };
}
