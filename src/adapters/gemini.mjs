/**
 * Google AI Studio Gemini REST API adapter (zero dependencies, built-in fetch).
 */
export function createGeminiAdapter(options = {}) {
  const {
    baseUrl = 'https://generativelanguage.googleapis.com/v1beta',
    model = 'gemini-2.5-flash',
    apiKeyEnv = 'GEMINI_API_KEY',
    apiKey = null,
    temperature = 0.2,
    maxOutputTokens = 2048,
    timeoutMs = 120_000,
  } = options;

  return {
    name: 'gemini',
    model,
    async generate(request) {
      const startedAt = Date.now();
      const resolvedKey = apiKey ?? process.env[apiKeyEnv];
      if (!resolvedKey) {
        throw new Error(
          `gemini adapter requires env var "${apiKeyEnv}" (or explicit apiKey option).`
        );
      }

      const payload = {
        contents: [
          {
            role: 'user',
            parts: [{ text: request.prompt || '' }],
          },
        ],
        generationConfig: {
          temperature: request.temperature ?? temperature,
          maxOutputTokens: request.maxTokens ?? maxOutputTokens,
        },
      };

      if (request.system) {
        payload.systemInstruction = {
          parts: [{ text: request.system }],
        };
      }

      const cleanBase = baseUrl.replace(/\/+$/, '');
      const url = `${cleanBase}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(resolvedKey)}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        const rawText = await res.text();
        if (!res.ok) {
          throw new Error(`gemini HTTP ${res.status}: ${rawText.slice(0, 400)}`);
        }

        const data = JSON.parse(rawText);
        const parts = data?.candidates?.[0]?.content?.parts;
        if (!Array.isArray(parts) || parts.length === 0) {
          throw new Error('gemini response missing candidates[0].content.parts');
        }

        const text = parts
          .map((p) => (typeof p?.text === 'string' ? p.text : ''))
          .join('')
          .trim();

        return {
          text,
          model,
          adapter: 'gemini',
          latencyMs: Date.now() - startedAt,
          usage: data.usageMetadata || null,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
