import { spawn } from 'node:child_process';

/**
 * Count words in a string (whitespace-delimited tokens).
 */
export function countWords(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Count non-empty or total lines depending on options.
 */
export function countLines(text, ignoreEmpty = false) {
  const normalized = String(text || '').replace(/\r\n/g, '\n');
  if (!normalized.trim()) return 0;
  const lines = normalized.split('\n');
  return ignoreEmpty ? lines.filter((l) => l.trim().length > 0).length : lines.length;
}

/**
 * Run all deterministic pre-checks against a single output string.
 *
 * Supported check types:
 * - forbidden_regex: fails if any regex pattern matches output
 * - required_regex: fails if any regex pattern does not match output
 * - word_count: checks min / max word bounds
 * - char_count: checks min / max character bounds
 * - line_count: checks min / max line bounds
 * - script: runs command/script receiving output on stdin; exit 0 = pass
 *
 * Each check has severity: "hard_fail" (default) or "check".
 */
export async function runDeterministicChecks(output, checks = [], context = {}) {
  const text = String(output ?? '');
  const results = [];

  for (const check of checks) {
    const severity = check.severity || 'hard_fail';
    const base = {
      id: check.id,
      label: check.label || check.id,
      type: check.type,
      severity,
    };

    switch (check.type) {
      case 'forbidden_regex': {
        const patterns = normalizePatternList(check.patterns ?? check.pattern);
        const flags = check.flags ?? 'i';
        const matched = [];
        for (const rawPattern of patterns) {
          const re = new RegExp(rawPattern, flags);
          const m = text.match(re);
          if (m) matched.push(m[0]);
        }
        const pass = matched.length === 0;
        results.push({
          ...base,
          pass,
          reason: pass
            ? 'No forbidden pattern matched'
            : `Matched forbidden pattern: ${matched.slice(0, 3).map((s) => JSON.stringify(s)).join(', ')}`,
          evidence: matched[0] || null,
        });
        break;
      }

      case 'required_regex': {
        const patterns = normalizePatternList(check.patterns ?? check.pattern);
        const flags = check.flags ?? 'i';
        const missing = [];
        let firstMatch = null;
        for (const rawPattern of patterns) {
          const re = new RegExp(rawPattern, flags);
          const m = text.match(re);
          if (!m) {
            missing.push(rawPattern);
          } else if (!firstMatch) {
            firstMatch = m[0];
          }
        }
        const pass = missing.length === 0;
        results.push({
          ...base,
          pass,
          reason: pass
            ? `Matched required pattern (${firstMatch ?? 'ok'})`
            : `Missing required pattern: ${missing.join(', ')}`,
          evidence: firstMatch,
        });
        break;
      }

      case 'word_count': {
        const words = countWords(text);
        const minOk = check.min == null || words >= check.min;
        const maxOk = check.max == null || words <= check.max;
        const pass = minOk && maxOk;
        results.push({
          ...base,
          pass,
          reason: pass
            ? `${words} words within bounds [${check.min ?? 0}, ${check.max ?? '∞'}]`
            : `${words} words outside bounds [${check.min ?? 0}, ${check.max ?? '∞'}]`,
          evidence: `${words} words`,
        });
        break;
      }

      case 'char_count': {
        const chars = text.length;
        const minOk = check.min == null || chars >= check.min;
        const maxOk = check.max == null || chars <= check.max;
        const pass = minOk && maxOk;
        results.push({
          ...base,
          pass,
          reason: pass
            ? `${chars} chars within bounds [${check.min ?? 0}, ${check.max ?? '∞'}]`
            : `${chars} chars outside bounds [${check.min ?? 0}, ${check.max ?? '∞'}]`,
          evidence: `${chars} chars`,
        });
        break;
      }

      case 'line_count': {
        const lines = countLines(text, Boolean(check.ignoreEmpty));
        const minOk = check.min == null || lines >= check.min;
        const maxOk = check.max == null || lines <= check.max;
        const pass = minOk && maxOk;
        results.push({
          ...base,
          pass,
          reason: pass
            ? `${lines} lines within bounds [${check.min ?? 0}, ${check.max ?? '∞'}]`
            : `${lines} lines outside bounds [${check.min ?? 0}, ${check.max ?? '∞'}]`,
          evidence: `${lines} lines`,
        });
        break;
      }

      case 'script': {
        const scriptRes = await runCheckScript(check, text, context);
        results.push({
          ...base,
          pass: scriptRes.pass,
          reason: scriptRes.reason,
          evidence: scriptRes.evidence,
        });
        break;
      }

      default:
        throw new Error(`Unsupported deterministic check type "${check.type}" (id: "${check.id}")`);
    }
  }

  const hardFails = results.filter((r) => r.severity === 'hard_fail' && !r.pass);
  const softChecks = results.filter((r) => r.severity !== 'hard_fail');

  return {
    results,
    hardFails,
    hardFailCount: hardFails.length,
    softChecks,
    allPassed: results.every((r) => r.pass),
  };
}

function normalizePatternList(input) {
  if (Array.isArray(input)) return input.map(String);
  if (input == null) return [];
  return [String(input)];
}

function runCheckScript(check, outputText, context) {
  const {
    command,
    args = [],
    shell = false,
    timeoutMs = 15_000,
    cwd = context.cwd || process.cwd(),
  } = check;

  if (!command) {
    throw new Error(`script check "${check.id}" requires a "command" field.`);
  }

  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      shell,
      env: {
        ...process.env,
        PASS3_CASE_ID: String(context.caseId || ''),
        PASS3_VARIANT: String(context.variant || ''),
        PASS3_TRIAL: String(context.trial || ''),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      resolve({
        pass: false,
        reason: `Script timed out after ${timeoutMs}ms`,
        evidence: null,
      });
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        pass: false,
        reason: `Script failed to start: ${err.message}`,
        evidence: null,
      });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const detail = (stderr.trim() || stdout.trim() || `exit ${code}`).slice(0, 200);
      resolve({
        pass: code === 0,
        reason: code === 0 ? `Script passed (${detail})` : `Script failed (exit ${code}): ${detail}`,
        evidence: detail,
      });
    });

    child.stdin.write(outputText);
    child.stdin.end();
  });
}
