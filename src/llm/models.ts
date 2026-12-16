import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import type { PatchworkConfig } from '../config/env.js';

export function createLanguageModel(config: PatchworkConfig, modelName: string): LanguageModel {
  if (config.provider === 'anthropic') {
    return createAnthropic({ apiKey: config.apiKey, baseURL: config.baseUrl })(modelName);
  }
  if (config.provider === 'openai-compatible') {
    return createOpenAICompatible({
      name: 'openai-compatible',
      baseURL: config.baseUrl,
      apiKey: config.apiKey,
      supportsStructuredOutputs: true,
    })(modelName);
  }
  return createOpenAI({ apiKey: config.apiKey, baseURL: config.baseUrl })(modelName);
}
