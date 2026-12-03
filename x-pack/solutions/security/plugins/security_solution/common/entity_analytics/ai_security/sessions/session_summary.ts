/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Advanced setting that turns the session maintainer on for a space. Off by default. */
export const AI_AGENT_SESSIONS_SETTING = 'securitySolution:enableAiAgentSessions';

/** Runs the session job for the request's space now, and returns what it read and wrote. */
export const AI_AGENT_SESSIONS_RUN_URL = '/internal/security_solution/ai_agent_sessions/run';

export const AI_AGENT_SESSION_INDEX_PREFIX = '.ai-agent-sessions';

/** The index of a space's sessions, owned by the AI agent session maintainer. */
export const getAiAgentSessionIndex = (namespace: string): string =>
  `${AI_AGENT_SESSION_INDEX_PREFIX}-${namespace}`;

/** Sessions older than this are removed. */
export const SESSION_RETENTION_DAYS = 90;

/** At most this many command names are kept on a session. */
export const MAX_COMMAND_NAMES = 20;

/** The first prompt is cut at this many characters. */
export const MAX_FIRST_PROMPT_LENGTH = 2000;

/**
 * What kind of group a summary is, as its source says. A count never adds two kinds together:
 * a conversation, an agent run, an MCP connection and a launch Defend saw are different units.
 */
export type SessionKind = 'conversation' | 'agent_run' | 'mcp_connection' | 'endpoint_launch';

/** Which source saw the session: Elastic Defend, or the vendor's telemetry. */
export type SessionSource = 'endpoint' | 'claude_code' | 'cursor';

/** The field that holds the vendor's session ID, as the vendor gives it, with no prefix. */
/** The domain of an email address, lower-cased. Absent when there is no address or no domain. */
export const getEmailDomain = (email: string | undefined): string | undefined => {
  const domain = email
    ?.slice(email.lastIndexOf('@') + 1)
    .trim()
    .toLowerCase();
  return email?.includes('@') && domain ? domain : undefined;
};

export const SESSION_ID_FIELD = 'ai_agent_session.id';
/** The field that holds which sources saw the session. */
export const SESSION_SOURCES_FIELD = 'ai_agent_session.sources';

/**
 * One run of an AI agent. ECS fields where ECS has them, and custom fields under `ai_agent_session`:
 * the vendor's session ID, the sources that saw it, and what it did. It is not an entity, so it has
 * no `entity.*` field. A session with no vendor ID is one Defend launch and is found by
 * `process.entity_id`.
 */
export interface AiAgentSessionSummary {
  readonly '@timestamp': string;
  readonly event: {
    readonly start: string;
    readonly end?: string;
    /** When the job last wrote this summary. Set at write, so a rule can read the sessions written since its last run. */
    readonly ingested?: string;
  };
  readonly gen_ai: {
    readonly agent: {
      /**
       * The person's tool or the install. Absent when no source reported who ran the session: Claude
       * Code sends no account email for an API key, Bedrock, Vertex or Foundry, and the summary
       * doesn't invent an agent for it.
       */
      readonly id?: string;
      readonly name: string;
    };
    /** Absent when the vendor's telemetry reported no model request. */
    readonly request?: { readonly model: readonly string[] };
    /** Tokens the vendor reports for the session. Cache tokens are not in the input count. */
    readonly usage?: { readonly input_tokens: number; readonly output_tokens: number };
  };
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
    /** The vendor's session ID. Absent for a session with no vendor ID. Read it with `getSessionId`. */
    readonly id?: string;
    readonly sources: readonly SessionSource[];
    readonly headless: boolean;
    readonly permission_prompts_off: boolean;
    readonly prompts: number;
    readonly tool_calls: number;
    readonly commands: number;
    readonly command_names: readonly string[];
    /** The account email as a source reported it. Absent when none did. */
    readonly requester_email?: string;
    /** The lower-cased part of the requester's email after the `@`, so a list of company domains can be matched exactly. */
    readonly requester_domain?: string;
    /** The first prompt, cut at 2,000 characters. Absent when the vendor didn't send prompt text. */
    readonly first_prompt?: string;
    /** Model requests the vendor's telemetry reported. */
    readonly requests: number;
    /** Distinct files outside the working directory, from Defend. Absent without a Defend launch. */
    readonly files_outside_working_directory?: number;
    /** Distinct network destinations, from Defend. Absent without a Defend launch. */
    readonly network_destinations?: number;
  };
}

/** The index mapping, strict so a field nothing reads can't creep in. */
export const AI_AGENT_SESSION_MAPPINGS = {
  dynamic: 'strict',
  properties: {
    '@timestamp': { type: 'date' },
    event: {
      properties: { start: { type: 'date' }, end: { type: 'date' }, ingested: { type: 'date' } },
    },
    gen_ai: {
      properties: {
        agent: { properties: { id: { type: 'keyword' }, name: { type: 'keyword' } } },
        request: { properties: { model: { type: 'keyword' } } },
        usage: { properties: { input_tokens: { type: 'long' }, output_tokens: { type: 'long' } } },
      },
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
        id: { type: 'keyword' },
        sources: { type: 'keyword' },
        headless: { type: 'boolean' },
        permission_prompts_off: { type: 'boolean' },
        prompts: { type: 'integer' },
        tool_calls: { type: 'integer' },
        commands: { type: 'integer' },
        command_names: { type: 'keyword' },
        requester_email: { type: 'keyword' },
        requester_domain: { type: 'keyword' },
        first_prompt: { type: 'keyword', ignore_above: MAX_FIRST_PROMPT_LENGTH + 100 },
        requests: { type: 'integer' },
        files_outside_working_directory: { type: 'integer' },
        network_destinations: { type: 'integer' },
      },
    },
  },
} as const;

/** The vendor's session ID of a summary. Every read of the ID goes through here. */
export const getSessionId = (summary: AiAgentSessionSummary): string | undefined =>
  summary.ai_agent_session.id;

/** The ID fields of a summary, for the vendor's session ID and the sources that saw it. */
export const buildSessionIdFields = (
  sessionId: string | undefined,
  sources: readonly SessionSource[]
): Pick<AiAgentSessionSummary['ai_agent_session'], 'id' | 'sources'> => ({
  ...(sessionId !== undefined && { id: sessionId }),
  sources,
});

/**
 * The document ID: the tool, then the vendor's session ID or, where there is none, the launch's
 * root process, so two tools can never overwrite each other. Only the maintainer writes it, and
 * nothing reads or parses it.
 */
export const getSessionDocId = (summary: AiAgentSessionSummary): string =>
  `${summary.gen_ai.agent.name}:${getSessionId(summary) ?? summary.process?.entity_id ?? ''}`;
