import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADAPTER_NAMES } from './adapters/index.mjs';
import { loadSuiteConfig } from './config.mjs';
import { initSuite } from './init.mjs';
import { generateReportFile } from './report.mjs';
import { runEvalSuite } from './runner.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'));

const BOOLEAN_FLAGS = new Set([
  'help',
  'version',
  'force',
  'dry-run',
  'json',
  'fail-on-reject',
]);

export function parseArgv(argv) {
  const positional = [];
  const flags = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) {
        const key = token.slice(2, eqIdx);
        flags[key] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (BOOLEAN_FLAGS.has(key)) {
          flags[key] = true;
        } else if (next && !next.startsWith('-')) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else if (token.startsWith('-') && token.length === 2) {
      const short = token.slice(1);
      const map = { h: 'help', v: 'version', c: 'config', o: 'out', f: 'force' };
      const key = map[short] || short;
      const next = argv[i + 1];
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
      } else if (next && !next.startsWith('-')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(token);
    }
  }

  return { command: positional[0] || null, args: positional.slice(1), flags };
}

export function getHelpText() {
  return `pass3-eval v${pkg.version} — Strict pass^k prompt & skill evaluation CLI

Usage:
  pass3-eval init [dir] [--force] [--name <suite-name>]
      Scaffold a runnable zero-API-key eval suite (cases/, checks.json,
      sealed.txt, rubric.md, baseline.txt, candidate.txt, pass3.config.json).

  pass3-eval run [--config pass3.config.json] [options]
      Run baseline vs candidate across k independent trials with deterministic
      hard-fail pre-checks, order-swapped blind judging, and non-regression ratchet.

      Options:
        --config <path>         Path to pass3.config.json (default: ./pass3.config.json)
        --runs <k>              Independent trials per case (default: 3)
        --concurrency <n>       Max parallel (case, trial) workers (default: 6)
        --subset <mode>         Case subset: train | sealed | all (default: all)
        --baseline <file>       Override baseline prompt file
        --candidate <file>      Override candidate prompt file
        --adapter <name>        Override adapter: ${ADAPTER_NAMES.join(' | ')}
        --judge-adapter <name>  Override judge adapter: ${ADAPTER_NAMES.join(' | ')}
        --dry-run               Run instantly with deterministic mock adapter
        --fail-on-reject        Exit with code 2 if ratchet REJECTs or anti-overfit gate fails
        --out <path>            Write results JSON to a specific path
        --json                  Print final summary as JSON to stdout

  pass3-eval report <results.json> [--format html|markdown] [--out report.html]
      Generate a standalone Dark-Editorial HTML report (default) or a compact
      GitHub Actions Markdown PR summary (--format markdown).

Examples:
  pass3-eval init my-eval
  cd my-eval && pass3-eval run --dry-run --fail-on-reject
  pass3-eval report runs/<timestamp>/results.json --out report.html
  pass3-eval report runs/<timestamp>/results.json --format markdown --out summary.md
`;
}

export async function runCli(argv, io = {}) {
  const stdout = io.stdout || ((line) => process.stdout.write(`${line}\n`));
  const stderr = io.stderr || ((line) => process.stderr.write(`${line}\n`));

  const { command, args, flags } = parseArgv(argv);

  if (flags.version) {
    stdout(pkg.version);
    return 0;
  }

  if (!command || flags.help || command === 'help') {
    stdout(getHelpText());
    return 0;
  }

  try {
    if (command === 'init') {
      const targetDir = args[0] || '.';
      const result = initSuite(targetDir, {
        force: Boolean(flags.force),
        name: typeof flags.name === 'string' ? flags.name : undefined,
      });

      stdout(`Initialized pass3-eval suite at ${result.root}`);
      stdout(`  Created: ${result.written.length} file(s)${result.skipped.length ? ` (skipped ${result.skipped.length} existing)` : ''}`);
      stdout('');
      stdout('Next steps (zero API keys needed):');
      stdout(`  cd ${targetDir}`);
      stdout('  pass3-eval run --dry-run');
      stdout('  pass3-eval report runs/<timestamp>/results.json --out report.html');
      return 0;
    }

    if (command === 'run') {
      const configPath = typeof flags.config === 'string' ? flags.config : 'pass3.config.json';
      if (!existsSync(resolve(configPath))) {
        throw new Error(
          `Config file not found at "${configPath}". Run "pass3-eval init" first or pass --config <path>.`
        );
      }

      const overrides = {};
      if (flags.runs !== undefined) overrides.runs = Number(flags.runs);
      if (flags.concurrency !== undefined) overrides.concurrency = Number(flags.concurrency);
      if (typeof flags.subset === 'string') overrides.subset = flags.subset;
      if (typeof flags.baseline === 'string') overrides.baseline = flags.baseline;
      if (typeof flags.candidate === 'string') overrides.candidate = flags.candidate;
      if (typeof flags.adapter === 'string') overrides.adapterConfig = { type: flags.adapter };
      if (typeof flags['judge-adapter'] === 'string') {
        overrides.judgeAdapterConfig = { type: flags['judge-adapter'] };
      }

      const suite = loadSuiteConfig(configPath, overrides);
      const dryRun = Boolean(flags['dry-run']);

      const { ledger, ledgerPath } = await runEvalSuite(suite, {
        dryRun,
        writeLedger: true,
        outPath: typeof flags.out === 'string' ? flags.out : null,
      });

      if (flags.json) {
        stdout(JSON.stringify({ ledgerPath, summary: ledger.summary }, null, 2));
      } else {
        const s = ledger.summary;
        const k = ledger.config.runs;
        const trainB = s.train.baseline;
        const trainC = s.train.candidate;
        const sealedC = s.sealed.candidate;

        stdout(`pass3-eval · ${ledger.suiteName}${dryRun ? ' [DRY RUN]' : ''}`);
        stdout(`  Adapter:        ${ledger.models.generation.adapter}/${ledger.models.generation.model} (judge: ${ledger.models.judge.adapter}/${ledger.models.judge.model})`);
        stdout(`  Train pass^${k}:   Base ${trainB.casesPassed}/${trainB.casesTotal} (${trainB.trialsPassed}/${trainB.trialsTotal} runs) -> Cand ${trainC.casesPassed}/${trainC.casesTotal} (${trainC.trialsPassed}/${trainC.trialsTotal} runs)`);
        if (sealedC.casesTotal > 0) {
          stdout(`  Sealed pass^${k}:  Cand ${sealedC.casesPassed}/${sealedC.casesTotal} (${sealedC.trialsPassed}/${sealedC.trialsTotal} runs)`);
        }
        stdout(`  Swap agreement: ${(s.swapAgreement.rate * 100).toFixed(1)}% (${s.swapAgreement.agreed}/${s.swapAgreement.total}, ${s.swapAgreement.disagreements} disagreement(s) -> NO)`);
        stdout(`  Hard fails:     ${s.hardFails.baseline} -> ${s.hardFails.candidate} (delta ${s.hardFails.delta > 0 ? `+${s.hardFails.delta}` : s.hardFails.delta})`);
        if (s.overfit.warning) {
          stdout(`  OVERFIT WARN:   ${s.overfit.message}`);
        }
        stdout(`  Ratchet:        ${s.ratchet.verdict} — ${s.ratchet.reason}`);
        stdout(`  Ledger saved:   ${ledgerPath}`);
      }

      const failOnReject = Boolean(flags['fail-on-reject']);
      const ratchetRejected = ledger.summary.ratchet.verdict !== 'KEEP';
      const overfitFailed = Boolean(ledger.summary.overfit?.warning);
      if (failOnReject && (ratchetRejected || overfitFailed)) {
        const reasons = [];
        if (ratchetRejected) reasons.push(`ratchet=${ledger.summary.ratchet.verdict}`);
        if (overfitFailed) reasons.push('anti-overfit gate triggered');
        stderr(`CI gate failed (--fail-on-reject): ${reasons.join(', ')}`);
        return 2;
      }

      return 0;
    }

    if (command === 'report') {
      const resultsPath = args[0];
      if (!resultsPath) {
        throw new Error(
          'Missing <results.json> argument. Usage: pass3-eval report <results.json> [--format html|markdown] [--out report.html]'
        );
      }
      const outPath = typeof flags.out === 'string' ? flags.out : undefined;
      const format = typeof flags.format === 'string' ? flags.format : 'html';
      const result = generateReportFile(resultsPath, outPath, { format });
      if (result.format === 'markdown') {
        stdout(`Generated GitHub Actions Markdown summary: ${result.outPath}`);
      } else {
        stdout(`Generated standalone dark HTML report: ${result.outPath}`);
      }
      return 0;
    }

    throw new Error(`Unknown command "${command}". Run "pass3-eval --help" for usage.`);
  } catch (err) {
    stderr(`Error: ${err.message}`);
    return 1;
  }
}
