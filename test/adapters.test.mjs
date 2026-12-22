import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import {
  createAdapter,
  createCommandAdapter,
  createGeminiAdapter,
  createMockAdapter,
  createOpenAICompatAdapter,
} from '../src/adapters/index.mjs';

test('mock adapter produces deterministic generation and judge responses', async () => {
  const adapter = createMockAdapter();
  const base = await adapter.generate({
    role: 'generation',
    system: 'Write a short update.',
    prompt: 'Topic: Cache lookup fix',
    meta: { variant: 'baseline', caseId: '01', trial: 2 },
  });
  const cand = await adapter.generate({
    role: 'generation',
    system: 'Write concise anti-slop update with concrete numbers and closing question.',
    prompt: 'Topic: Cache lookup fix',
    meta: { variant: 'candidate', caseId: '01', trial: 2 },
  });
  assert.match(base.text, /game-changing/i);
  assert.match(cand.text, /concrete result first/i);
  assert.match(cand.text, /\?$/);
});

test('command adapter runs subprocess via stdin and argument templates', async () => {
  const stdinAdapter = createCommandAdapter({
    command: process.execPath,
    args: [
      '-e',
      'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>process.stdout.write("ECHO:"+s.trim()))',
    ],
    model: 'node-stdin',
  });
  const r1 = await stdinAdapter.generate({ system: 'SYS', prompt: 'HELLO' });
  assert.equal(r1.text, 'ECHO:SYS\n\n---\n\nHELLO');

  const argAdapter = createCommandAdapter({
    command: process.execPath,
    args: ['-e', 'process.stdout.write("ARG:" + process.argv[1])', '{prompt}'],
    model: 'node-arg',
  });
  const r2 = await argAdapter.generate({ prompt: 'WORLD' });
  assert.equal(r2.text, 'ARG:WORLD');
});

test('openai-compat and gemini adapters work cleanly against HTTP endpoints', async () => {
  let lastAuth = '';
  let lastGeminiKey = '';

  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      if (req.url === '/v1/chat/completions') {
        lastAuth = req.headers.authorization || '';
        const parsed = JSON.parse(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: parsed.model,
            choices: [{ message: { content: `openai-ok:${parsed.messages.at(-1).content}` } }],
          })
        );
        return;
      }

      if (req.url?.startsWith('/v1beta/models/gemini-test:generateContent')) {
        const u = new URL(req.url, 'http://127.0.0.1');
        lastGeminiKey = u.searchParams.get('key') || '';
        const parsed = JSON.parse(body);
        const prompt = parsed.contents?.[0]?.parts?.[0]?.text || '';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: `gemini-ok:${prompt}` }] } }],
          })
        );
        return;
      }

      res.writeHead(404);
      res.end('not found');
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const oa = createOpenAICompatAdapter({
      baseUrl: `http://127.0.0.1:${port}/v1`,
      model: 'gpt-test',
      apiKey: 'test-oa-key',
    });
    const oaRes = await oa.generate({ system: 'sys', prompt: 'ping' });
    assert.equal(oaRes.text, 'openai-ok:ping');
    assert.equal(lastAuth, 'Bearer test-oa-key');

    const gem = createGeminiAdapter({
      baseUrl: `http://127.0.0.1:${port}/v1beta`,
      model: 'gemini-test',
      apiKey: 'test-gem-key',
    });
    const gemRes = await gem.generate({ system: 'sys', prompt: 'pong' });
    assert.equal(gemRes.text, 'gemini-ok:pong');
    assert.equal(lastGeminiKey, 'test-gem-key');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('createAdapter rejects unknown adapter names cleanly', () => {
  assert.throws(() => createAdapter('does-not-exist'), /Unknown adapter/);
});
