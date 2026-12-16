import 'dotenv/config';
import { z } from 'zod';

export const providerSchema = z.enum(['openai', 'anthropic', 'openai-compatible']);
export type Provider = z.infer<typeof providerSchema>;

export interface PatchworkModels {
  planner: string;
  coder: string;
  reviewer: string;
  qa: string;
  integrator: string;
}

export interface PatchworkConfig {
  provider: Provider;
  apiKey: string;
  baseUrl: string;
  models: PatchworkModels;
  maxRounds: number;
  maxSteps: number;
  pollIntervalMs: number;
  runTimeoutMs: number;
  historyCharBudget: number;
  maxPostsPerTurn: number;
  maxBoardMessages: number;
  outputDir: string;
}

export class PatchworkConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PatchworkConfigurationError';
  }
}

const envSchema = z.object({
  MODEL_PROVIDER: providerSchema.default('openai'),
  MODEL_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  MODEL_BASE_URL: z.string().url().optional(),
  PLANNER_MODEL: z.string().min(1).optional(),
  CODER_MODEL: z.string().min(1).optional(),
  REVIEWER_MODEL: z.string().min(1).optional(),
  QA_MODEL: z.string().min(1).optional(),
  INTEGRATOR_MODEL: z.string().min(1).optional(),
  MAX_ROUNDS: z.coerce.number().int().min(0).max(3).default(1),
  MAX_STEPS: z.coerce.number().int().min(2).max(40).default(16),
  POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(10_000).default(400),
  RUN_TIMEOUT_MS: z.coerce.number().int().min(10_000).max(3_600_000).default(900_000),
  HISTORY_CHAR_BUDGET: z.coerce.number().int().min(1_000).max(1_000_000).default(60_000),
  MAX_POSTS_PER_TURN: z.coerce.number().int().min(1).max(10).default(3),
  MAX_BOARD_MESSAGES: z.coerce.number().int().min(10).max(1_000).default(60),
  OUTPUT_DIR: z.string().min(1).default('output'),
});

const defaults: Record<Provider, PatchworkModels> = {
  openai: {
    planner: 'gpt-4.1',
    coder: 'gpt-4.1',
    reviewer: 'gpt-4.1',
    qa: 'gpt-4.1-mini',
    integrator: 'gpt-4.1-mini',
  },
  anthropic: {
    planner: 'claude-sonnet-5-5',
    coder: 'claude-sonnet-5-5',
    reviewer: 'claude-sonnet-5-5',
    qa: 'claude-haiku-5-5',
    integrator: 'claude-haiku-5-5',
  },
  'openai-compatible': {
    planner: 'gpt-4.1',
    coder: 'gpt-4.1',
    reviewer: 'gpt-4.1',
    qa: 'gpt-4.1-mini',
    integrator: 'gpt-4.1-mini',
  },
};

const baseUrls: Record<Provider, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  'openai-compatible': '',
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): PatchworkConfig {
  const parsed = envSchema.parse(env);
  const provider = parsed.MODEL_PROVIDER;
  const apiKey =
    parsed.MODEL_API_KEY ??
    (provider === 'anthropic' ? parsed.ANTHROPIC_API_KEY : parsed.OPENAI_API_KEY);
  if (!apiKey) {
    throw new PatchworkConfigurationError(
      'No API key found. Set MODEL_API_KEY, OPENAI_API_KEY or ANTHROPIC_API_KEY.',
    );
  }

  const baseUrl = parsed.MODEL_BASE_URL ?? baseUrls[provider];
  if (!baseUrl) {
    throw new PatchworkConfigurationError(
      'MODEL_BASE_URL is required for openai-compatible providers.',
    );
  }

  const modelDefaults = defaults[provider];
  return {
    provider,
    apiKey,
    baseUrl: baseUrl.replace(/\/$/, ''),
    models: {
      planner: parsed.PLANNER_MODEL ?? modelDefaults.planner,
      coder: parsed.CODER_MODEL ?? modelDefaults.coder,
      reviewer: parsed.REVIEWER_MODEL ?? modelDefaults.reviewer,
      qa: parsed.QA_MODEL ?? modelDefaults.qa,
      integrator: parsed.INTEGRATOR_MODEL ?? modelDefaults.integrator,
    },
    maxRounds: parsed.MAX_ROUNDS,
    maxSteps: parsed.MAX_STEPS,
    pollIntervalMs: parsed.POLL_INTERVAL_MS,
    runTimeoutMs: parsed.RUN_TIMEOUT_MS,
    historyCharBudget: parsed.HISTORY_CHAR_BUDGET,
    maxPostsPerTurn: parsed.MAX_POSTS_PER_TURN,
    maxBoardMessages: parsed.MAX_BOARD_MESSAGES,
    outputDir: parsed.OUTPUT_DIR,
  };
}
