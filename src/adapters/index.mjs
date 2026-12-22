import { createCommandAdapter } from './command.mjs';
import { createGeminiAdapter } from './gemini.mjs';
import { createMockAdapter } from './mock.mjs';
import { createOpenAICompatAdapter } from './openai-compat.mjs';

const FACTORIES = {
  mock: createMockAdapter,
  command: createCommandAdapter,
  'openai-compat': createOpenAICompatAdapter,
  gemini: createGeminiAdapter,
};

export const ADAPTER_NAMES = Object.keys(FACTORIES);

/**
 * Resolve an adapter config object or adapter name into an executable adapter.
 */
export function createAdapter(config) {
  if (!config) {
    return createMockAdapter();
  }
  if (typeof config === 'string') {
    const factory = FACTORIES[config];
    if (!factory) {
      throw new Error(
        `Unknown adapter "${config}". Supported adapters: ${ADAPTER_NAMES.join(', ')}`
      );
    }
    return factory({});
  }
  if (typeof config.generate === 'function') {
    return config;
  }

  const type = config.type || config.adapter || 'mock';
  const factory = FACTORIES[type];
  if (!factory) {
    throw new Error(
      `Unknown adapter "${type}". Supported adapters: ${ADAPTER_NAMES.join(', ')}`
    );
  }
  return factory(config);
}

export {
  createCommandAdapter,
  createGeminiAdapter,
  createMockAdapter,
  createOpenAICompatAdapter,
};
