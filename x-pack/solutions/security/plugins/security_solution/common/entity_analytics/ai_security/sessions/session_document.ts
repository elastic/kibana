/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Advanced setting that turns the session maintainer on for a space. Off by default. */
export const AI_AGENT_SESSIONS_SETTING = 'securitySolution:enableAiAgentSessions';

export const AI_AGENT_SESSION_INDEX_PREFIX = '.ai-agent-sessions';

/** The index of a space's sessions, owned by the AI agent session maintainer. */
export const getAiAgentSessionIndex = (namespace: string): string =>
  `${AI_AGENT_SESSION_INDEX_PREFIX}-${namespace}`;

/** Sessions older than this are removed. */
export const SESSION_RETENTION_DAYS = 90;

/** At most this many command names are kept on a session. */
export const MAX_COMMAND_NAMES = 20;

/** Which source saw the session: Elastic Defend, or the vendor's telemetry. */
export type SessionSource = 'endpoint' | 'claude_code' | 'cursor';

/**
 * One run of an AI agent. The ID is the vendor's session ID, or the launch's root process ID where
 * the vendor has none. ECS fields where ECS has them, and six custom fields under
 * `ai_agent_session` for what the session did.
 */
export interface AiAgentSessionDocument {
  readonly '@timestamp': string;
  readonly entity: {
    readonly id: string;
    readonly type: 'session';
    readonly source: readonly SessionSource[];
  };
  readonly event: { readonly start: string; readonly end?: string };
  readonly gen_ai: { readonly agent: { readonly id: string; readonly name: string } };
  /** Absent when only telemetry saw the session. */
  readonly host?: { readonly id: string; readonly name?: string };
  readonly user?: { readonly name: string };
  readonly process?: {
    readonly entity_id: string;
    readonly working_directory?: string;
    readonly interactive?: boolean;
    readonly entry_leader?: { readonly entry_meta?: { readonly type: string } };
  };
  readonly ai_agent_session: {
    readonly headless: boolean;
    readonly permission_prompts_off: boolean;
    readonly prompts: number;
    readonly tool_calls: number;
    readonly commands: number;
    readonly command_names: readonly string[];
  };
}

/** The index mapping, strict so a field nothing reads can't creep in. */
export const AI_AGENT_SESSION_MAPPINGS = {
  dynamic: 'strict',
  properties: {
    '@timestamp': { type: 'date' },
    entity: {
      properties: {
        id: { type: 'keyword' },
        type: { type: 'keyword' },
        source: { type: 'keyword' },
      },
    },
    event: { properties: { start: { type: 'date' }, end: { type: 'date' } } },
    gen_ai: {
      properties: { agent: { properties: { id: { type: 'keyword' }, name: { type: 'keyword' } } } },
    },
    host: { properties: { id: { type: 'keyword' }, name: { type: 'keyword' } } },
    user: { properties: { name: { type: 'keyword' } } },
    process: {
      properties: {
        entity_id: { type: 'keyword' },
        working_directory: { type: 'keyword' },
        interactive: { type: 'boolean' },
        entry_leader: {
          properties: { entry_meta: { properties: { type: { type: 'keyword' } } } },
        },
      },
    },
    ai_agent_session: {
      properties: {
        headless: { type: 'boolean' },
        permission_prompts_off: { type: 'boolean' },
        prompts: { type: 'integer' },
        tool_calls: { type: 'integer' },
        commands: { type: 'integer' },
        command_names: { type: 'keyword' },
      },
    },
  },
} as const;
