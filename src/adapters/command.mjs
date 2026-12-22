import { spawn } from 'node:child_process';

/**
 * Shell command / CLI adapter.
 * Runs any local CLI (e.g. `agy -p`, `claude -p`, `ollama run`, `python3 eval.py`)
 * by substituting `{prompt}`, `{system}`, `{model}` in args or piping via stdin.
 */
export function createCommandAdapter(options = {}) {
  const {
    command,
    args = [],
    model = 'command',
    inputMode = 'stdin', // 'stdin' | 'arg'
    timeoutMs = 120_000,
    cwd = process.cwd(),
    env = {},
    shell = false,
  } = options;

  if (!command || typeof command !== 'string') {
    throw new Error('command adapter requires a non-empty "command" string.');
  }

  return {
    name: 'command',
    model,
    async generate(request) {
      const startedAt = Date.now();
      const systemText = request.system || '';
      const promptText = request.prompt || '';
      const combined = systemText
        ? `${systemText}\n\n---\n\n${promptText}`
        : promptText;

      const resolvedArgs = args.map((arg) =>
        String(arg)
          .replaceAll('{prompt}', promptText)
          .replaceAll('{system}', systemText)
          .replaceAll('{combined}', combined)
          .replaceAll('{model}', model)
      );

      const usesArgPlaceholder = args.some((a) =>
        /\{(prompt|combined)\}/.test(String(a))
      );

      const childEnv = {
        ...process.env,
        ...env,
        PASS3_SYSTEM_PROMPT: systemText,
        PASS3_MODEL: model,
        PASS3_ROLE: request.role || 'generation',
      };

      const text = await runSubprocess({
        command,
        args: resolvedArgs,
        stdinText: inputMode === 'stdin' && !usesArgPlaceholder ? combined : null,
        timeoutMs,
        cwd,
        env: childEnv,
        shell,
      });

      return {
        text: text.trim(),
        model,
        adapter: 'command',
        latencyMs: Date.now() - startedAt,
      };
    },
  };
}

function runSubprocess({ command, args, stdinText, timeoutMs, cwd, env, shell }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      shell,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      reject(new Error(`command adapter timed out after ${timeoutMs}ms (${command})`));
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`command adapter failed to start "${command}": ${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        reject(
          new Error(
            `command adapter "${command}" exited with code ${code}: ${stderr.trim() || stdout.trim()}`
          )
        );
        return;
      }
      resolve(stdout);
    });

    if (stdinText !== null && stdinText !== undefined) {
      child.stdin.write(stdinText);
    }
    child.stdin.end();
  });
}
