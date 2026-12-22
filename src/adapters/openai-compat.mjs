/**
 * OpenAI-compatible HTTP chat completions adapter (zero dependencies, built-in fetch).
 * Works with OpenAI, OpenRouter, Together, Groq, Ollama /v1, LiteLLM, vLLM, etc.
 */
export function createOpenAICompatAdapter(options = {}) {
  const {
    baseUrl = 'https://api.openai.com/v1',
    model = 'gpt-4o-mini',
    apiKeyEnv = 'OPENAI_API_KEY',
    apiKey = null,
    temperature = 0.2,
    maxTokens = 1600,
    headers = {},
    timeoutMs = 120_000,
  } = options;

  return {
    name: 'openai-compat',
    model,
    async generate(request) {
      const startedAt = Date.now();
      const resolvedKey = apiKey ?? process.env[apiKeyEnv];
      if (!resolvedKey) {
        throw new Error(
          `openai-compat adapter requires env var "${apiKeyEnv}" (or explicit apiKey option).`
        );
      }

      const messages = [];
      if (request.system) {
        messages.push({ role: 'system', content: request.system });
      }
      messages.push({ role: 'user', content: request.prompt || '' });

      const body = {
        model,
        messages,
        temperature: request.temperature ?? temperature,
        max_tokens: request.maxTokens ?? maxTokens,
      };

      const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${resolvedKey}`,
            ...headers,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        const rawText = await res.text();
        if (!res.ok) {
          throw new Error(
            `openai-compat HTTP ${res.status} from ${url}: ${rawText.slice(0, 400)}`
          );
        }

        const data = JSON.parse(rawText);
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content !== 'string') {
          throw new Error('openai-compat response missing choices[0].message.content');
        }

        return {
          text: content.trim(),
          model: data.model || model,
          adapter: 'openai-compat',
          latencyMs: Date.now() - startedAt,
          usage: data.usage || null,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
