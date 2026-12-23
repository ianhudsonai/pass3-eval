import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';

/**
 * Load a pass3-eval suite from a config file path (pass3.config.json).
 */
export function loadSuiteConfig(configPath, overrides = {}) {
  const absConfigPath = resolve(configPath);
  if (!existsSync(absConfigPath)) {
    throw new Error(`Config file not found: ${absConfigPath}`);
  }

  const suiteDir = resolve(absConfigPath, '..');
  const raw = JSON.parse(readFileSync(absConfigPath, 'utf8'));

  const resolveRel = (relPath, fallback) => {
    const p = relPath ?? fallback;
    if (!p) return null;
    return isAbsolute(p) ? p : resolve(suiteDir, p);
  };

  const casesDir = resolveRel(raw.casesDir, 'cases');
  const answersDir = resolveRel(raw.answersDir, 'answers');
  const checksPath = resolveRel(raw.checksFile, 'checks.json');
  const sealedPath = resolveRel(raw.sealedFile, 'sealed.txt');
  const rubricPath = resolveRel(raw.rubricFile, 'rubric.md');
  const baselinePath = resolveRel(overrides.baseline ?? raw.baselineFile, 'baseline.txt');
  const candidatePath = resolveRel(overrides.candidate ?? raw.candidateFile, 'candidate.txt');
  const runsDir = resolveRel(raw.runsDir, 'runs');
  const mockFixturesPath = resolveRel(
    overrides.mockFixturesFile ?? raw.mockFixturesFile ?? raw.adapter?.fixturesFile,
    null
  );

  if (!existsSync(casesDir)) {
    throw new Error(`Cases directory not found: ${casesDir}`);
  }
  if (!existsSync(checksPath)) {
    throw new Error(`Checks file not found: ${checksPath}`);
  }
  if (!existsSync(baselinePath)) {
    throw new Error(`Baseline prompt file not found: ${baselinePath}`);
  }
  if (!existsSync(candidatePath)) {
    throw new Error(`Candidate prompt file not found: ${candidatePath}`);
  }

  const checksConfig = JSON.parse(readFileSync(checksPath, 'utf8'));
  const sealedIds = loadSealedIds(sealedPath);
  const rubric = existsSync(rubricPath) ? readFileSync(rubricPath, 'utf8').trim() : '';
  const baselinePrompt = readFileSync(baselinePath, 'utf8').trim();
  const candidatePrompt = readFileSync(candidatePath, 'utf8').trim();
  const mockFixtures =
    mockFixturesPath && existsSync(mockFixturesPath)
      ? JSON.parse(readFileSync(mockFixturesPath, 'utf8'))
      : null;

  const allCases = loadCases(casesDir, answersDir, sealedIds);
  const subset = overrides.subset || raw.subset || 'all';
  const selectedCases = filterCasesBySubset(allCases, subset);

  if (selectedCases.length === 0) {
    throw new Error(`No cases found for subset "${subset}" in ${casesDir}`);
  }

  return {
    suiteName: raw.name || basename(suiteDir),
    description: raw.description || '',
    suiteDir,
    configPath: absConfigPath,
    runsDir,
    runs: Number(overrides.runs ?? raw.runs ?? 3),
    concurrency: Number(overrides.concurrency ?? raw.concurrency ?? 6),
    subset,
    passThreshold: checksConfig.passThreshold ?? raw.passThreshold ?? 'all',
    overfitDropThreshold: Number(raw.overfitDropThreshold ?? 0.15),
    baselineLabel: raw.baselineLabel || basename(baselinePath),
    candidateLabel: raw.candidateLabel || basename(candidatePath),
    baselinePrompt,
    candidatePrompt,
    rubric,
    deterministicChecks: Array.isArray(checksConfig.deterministic)
      ? checksConfig.deterministic
      : [],
    judgeChecks: Array.isArray(checksConfig.judge) ? checksConfig.judge : [],
    adapterConfig: overrides.adapterConfig ?? raw.adapter ?? { type: 'mock' },
    judgeAdapterConfig:
      overrides.judgeAdapterConfig ?? raw.judgeAdapter ?? overrides.adapterConfig ?? raw.adapter ?? { type: 'mock' },
    mockFixtures,
    cases: selectedCases,
    totalCasesInSuite: allCases.length,
    sealedIds: Array.from(sealedIds),
  };
}

export function loadSealedIds(sealedPath) {
  const set = new Set();
  if (!sealedPath || !existsSync(sealedPath)) return set;
  const lines = readFileSync(sealedPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const normalized = line.replace(/\.(md|txt|json)$/i, '');
    set.add(line);
    set.add(normalized);
  }
  return set;
}

function loadCases(casesDir, answersDir, sealedIds) {
  const files = readdirSync(casesDir)
    .filter((f) => /\.(md|txt|json)$/i.test(f) && !f.startsWith('.'))
    .sort((a, b) => a.localeCompare(b, 'en'));

  return files.map((file) => {
    const ext = extname(file);
    const id = basename(file, ext);
    const fullPath = join(casesDir, file);
    const rawContent = readFileSync(fullPath, 'utf8').trim();

    let title = id;
    let input = rawContent;
    let reference = '';

    if (ext.toLowerCase() === '.json') {
      const obj = JSON.parse(rawContent);
      title = obj.title || id;
      input = obj.input || obj.prompt || '';
      reference = obj.reference || obj.answer || '';
    } else {
      const firstHeading = rawContent.match(/^#\s+(.+)$/m);
      if (firstHeading) title = firstHeading[1].trim();
    }

    if (!reference && answersDir && existsSync(answersDir)) {
      for (const candidateExt of ['.md', '.txt']) {
        const ansPath = join(answersDir, `${id}${candidateExt}`);
        if (existsSync(ansPath)) {
          reference = readFileSync(ansPath, 'utf8').trim();
          break;
        }
      }
    }

    const isSealed = sealedIds.has(id) || sealedIds.has(file);

    return {
      id,
      file,
      title,
      subset: isSealed ? 'sealed' : 'train',
      input,
      reference,
    };
  });
}

function filterCasesBySubset(cases, subset) {
  if (subset === 'all') return cases;
  if (subset === 'train') return cases.filter((c) => c.subset === 'train');
  if (subset === 'sealed') return cases.filter((c) => c.subset === 'sealed');
  throw new Error(`Invalid --subset "${subset}". Expected one of: train, sealed, all`);
}
