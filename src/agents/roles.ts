import type { PatchworkConfig } from '../config/env.js';

export const AGENT_ROLES = ['planner', 'coder', 'reviewer', 'qa', 'integrator'] as const;
export type AgentRoleId = (typeof AGENT_ROLES)[number];

export function isAgentRole(value: string): value is AgentRoleId {
  return (AGENT_ROLES as readonly string[]).includes(value);
}

export function modelForRole(config: PatchworkConfig, role: AgentRoleId): string {
  switch (role) {
    case 'planner':
      return config.models.planner;
    case 'coder':
      return config.models.coder;
    case 'reviewer':
      return config.models.reviewer;
    case 'qa':
      return config.models.qa;
    case 'integrator':
      return config.models.integrator;
  }
}
