import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Scaffold a runnable, zero-API-key pass3-eval suite.
 * Users can run `pass3-eval run --dry-run` or `pass3-eval run --adapter mock` in 3 seconds.
 */
export function initSuite(targetDir = '.', options = {}) {
  const { force = false, name = 'demo-release-notes' } = options;
  const root = resolve(targetDir);
  const casesDir = join(root, 'cases');

  const files = {
    'pass3.config.json': JSON.stringify(
      {
        name,
        description:
          'Demo pass^3 evaluation suite comparing a loose baseline prompt against a structured anti-slop candidate prompt.',
        runs: 3,
        concurrency: 6,
        subset: 'all',
        passThreshold: 'all',
        overfitDropThreshold: 0.15,
        baselineLabel: 'Baseline prompt',
        candidateLabel: 'Candidate prompt (v2)',
        casesDir: 'cases',
        checksFile: 'checks.json',
        sealedFile: 'sealed.txt',
        rubricFile: 'rubric.md',
        baselineFile: 'baseline.txt',
        candidateFile: 'candidate.txt',
        runsDir: 'runs',
        adapter: {
          type: 'mock',
          model: 'mock-deterministic-v1',
        },
        judgeAdapter: {
          type: 'mock',
          model: 'mock-deterministic-judge',
        },
      },
      null,
      2
    ) + '\n',

    'baseline.txt': [
      'Write a short public engineering update for the feature or fix described by the user.',
      'Make it engaging and clear for developers.',
    ].join('\n') + '\n',

    'candidate.txt': [
      'Write a concise, anti-slop technical update for builders.',
      'Rules:',
      '1. Lead immediately with the concrete outcome and measured before/after numbers.',
      '2. Include one honest trade-off, edge case, or rollback detail.',
      '3. End with one sharp question that invites builders to share their own workflow.',
      '4. Never use hype buzzwords (game-changing, excited to announce, fast-paced world, cutting-edge), rocket emojis, or hashtags.',
      '5. Keep the full draft between 45 and 160 words.',
    ].join('\n') + '\n',

    'rubric.md': [
      '# Evaluation Rubric',
      '',
      'Score each binary check strictly from the output text alone.',
      'Cite a short verbatim quote for every verdict. If a requirement is vague or implied rather than explicit, mark pass=false.',
    ].join('\n') + '\n',

    'sealed.txt': [
      '# Holdout cases kept untouched during prompt iteration (1-in-4 split).',
      '# If sealed pass^3 drops >15 percentage points below train pass^3, flag overfitting.',
      '04-sealed-migration',
    ].join('\n') + '\n',

    'checks.json': JSON.stringify(
      {
        passThreshold: 'all',
        deterministic: [
          {
            id: 'no_hype_slop',
            label: 'Zero hype buzzwords or rocket emoji',
            type: 'forbidden_regex',
            severity: 'hard_fail',
            patterns: [
              'game-changing',
              'excited to announce',
              'fast-paced world',
              'cutting-edge',
              '🚀',
            ],
            flags: 'i',
          },
          {
            id: 'no_hashtags',
            label: 'Zero hashtags',
            type: 'forbidden_regex',
            severity: 'hard_fail',
            pattern: '(^|\\s)#[a-z0-9_]+',
            flags: 'i',
          },
          {
            id: 'word_budget',
            label: 'Word count within 40–170 words',
            type: 'word_count',
            severity: 'hard_fail',
            min: 40,
            max: 170,
          },
        ],
        judge: [
          {
            id: 'concrete_metrics',
            label: 'Cites concrete before/after metrics',
            description: 'Includes specific measured numbers (latency, count, failures, or timings) rather than vague claims.',
          },
          {
            id: 'honest_tradeoff',
            label: 'Names a real trade-off or caveat',
            description: 'Explicitly acknowledges one trade-off, overhead, edge case, or rollback constraint.',
          },
          {
            id: 'plain_language',
            label: 'Plain, anti-slop technical voice',
            description: 'Reads like a builder explaining real work, with zero promotional fluff or filler.',
          },
          {
            id: 'sharp_closing_question',
            label: 'Ends with one specific builder question',
            description: 'Closes with a direct question related to the technical topic.',
          },
        ],
      },
      null,
      2
    ) + '\n',

    'cases/01-cache-latency.md': [
      '# Cache Key Normalization',
      '',
      'Topic: Cache key normalization cut p95 lookup latency from 480ms to 112ms across 140 production queries.',
      'Context: Normalization adds 40ms setup overhead during cold boot, but eliminated duplicate misses and kept rollback trivial.',
    ].join('\n') + '\n',

    'cases/02-offline-sync.md': [
      '# Offline Queue Recovery',
      '',
      'Topic: Fixed offline queue replay dropping stale rows after a 2-hour airplane mode gap.',
      'Context: Tested 96 replayed mutations; recovery dropped from 18.4s to 1.9s with deterministic idempotency keys.',
    ].join('\n') + '\n',

    'cases/03-parser-crash.md': [
      '# Malformed Input Guard',
      '',
      'Topic: Stopped an unguarded numeric parser from freezing search on 100,000-digit user-submitted strings.',
      'Context: Regression test suite ran 36 malformed payloads with 0 failures and sub-2ms rejection.',
    ].join('\n') + '\n',

    'cases/04-sealed-migration.md': [
      '# Schema Migration Dry-Run',
      '',
      'Topic: Added pre-flight shadow table checks before running SQLite migrations on mobile clients.',
      'Context: Holdout case testing unseen phrasing — verified across 120 simulated upgrades with clean rollback.',
    ].join('\n') + '\n',
  };

  mkdirSync(casesDir, { recursive: true });

  const written = [];
  const skipped = [];

  for (const [relPath, content] of Object.entries(files)) {
    const absPath = join(root, relPath);
    if (existsSync(absPath) && !force) {
      skipped.push(relPath);
      continue;
    }
    mkdirSync(resolve(absPath, '..'), { recursive: true });
    writeFileSync(absPath, content, 'utf8');
    written.push(relPath);
  }

  return {
    root,
    written,
    skipped,
  };
}
