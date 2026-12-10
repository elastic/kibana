/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Advanced setting that stores a summary of each session and runs the job that writes them. Off by
 * default: the session list is then read straight from the sources when it is asked for.
 */
export const AI_AGENT_SESSIONS_STORE_SETTING = 'securitySolution:storeAiAgentSessions';

/** Runs the session job for the request's space now, and returns what it read and wrote. Needs the store setting on. */
export const AI_AGENT_SESSIONS_RUN_URL = '/internal/security_solution/ai_agent_sessions/run';

/** The session list for a time window and a filter. Everything on the page reads sessions through this route. */
export const AI_AGENT_SESSIONS_LIST_URL = '/internal/security_solution/ai_agent_sessions/list';

/** One session by its ID, read from the sources with no list built. */
export const AI_AGENT_SESSION_GET_URL = '/internal/security_solution/ai_agent_sessions/get';
/** The sessions of one person's accounts or one machine, read from the sources with no list built. */
export const AI_AGENT_SESSIONS_FOR_ENTITY_URL =
  '/internal/security_solution/ai_agent_sessions/for_entity';

/**
 * What a scoped read says about how much it read. `partial` is true when a source hit a row cap or a
 * shard failed, so the result may be incomplete.
 */
export interface ScopedSessionsRead {
  readonly partial: boolean;
  /** Milliseconds the server took. */
  readonly took: number;
  /** The ES|QL and search requests the read made. */
  readonly queries: number;
}

export interface AiAgentSessionGetResponse extends ScopedSessionsRead {
  /** Absent when no session with this ID was found in the records read. */
  readonly summary?: AiAgentSessionSummary;
}

/** The part of a session summary an AI tools section reads. */
export type AiToolsSessionSummary = Pick<AiAgentSessionSummary, 'user' | 'host' | 'tags'> & {
  readonly event: Pick<AiAgentSessionSummary['event'], 'start'>;
  readonly gen_ai: AiAgentSessionSummary['gen_ai'];
  readonly process?: Pick<
    NonNullable<AiAgentSessionSummary['process']>,
    'entity_id' | 'entry_leader' | 'interactive'
  >;
  readonly ai_agent_session: AiAgentSessionSummary['ai_agent_session'] & {
    /** A service which the provider record identifies as the runtime of this group. */
    readonly hosted_service?: string;
  };
};

export interface AiAgentSessionsForEntityResponse extends ScopedSessionsRead {
  readonly sessions: readonly AiToolsSessionSummary[];
}

/**
 * Where the list comes from. `direct` reads the sources and works the sessions out on each request and
 * stores nothing. `stored` reads the summaries the job wrote.
 */
export type SessionsMode = 'direct' | 'stored';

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
export type SessionSource =
  | 'endpoint'
  | 'claude_code'
  | 'cursor'
  | 'agent_builder'
  | 'claude_desktop'
  | 'google_adk'
  | 'codex'
  | 'chatgpt_enterprise';

/** The domain of an email address, lower-cased. Absent when there is no address or no domain. */
export const getEmailDomain = (email: string | undefined): string | undefined => {
  const domain = email
    ?.slice(email.lastIndexOf('@') + 1)
    .trim()
    .toLowerCase();
  return email?.includes('@') && domain ? domain : undefined;
};

/** The field that holds the group's native ID, as its source gives it, with no prefix. */
export const SESSION_ID_FIELD = 'ai_agent_session.id';
/** The field that holds which sources saw the session. */
export const SESSION_SOURCES_FIELD = 'ai_agent_session.sources';

/**
 * One run of an AI agent. ECS fields where ECS has them, and custom fields under `ai_agent_session`:
 * the vendor's session ID, the sources that saw it, and what it did. It is not an entity, so it has
 * no `entity.*` field. A session with no vendor ID is one Defend launch and is found by
 * `process.entity_id`.
 */
/** The root record of one source's evidence for a group: where to read it. */
export interface SourceRef {
  readonly index: string;
  /** The record's `_id`. */
  readonly id: string;
}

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
       * The source's own agent ID, for an agent that runs in the source's service. Absent for a
       * local tool: the page groups those by account or install, and no source named an agent.
       */
      readonly id?: string;
      readonly name: string;
    };
    /** Absent when the vendor's telemetry reported no model request. */
    readonly request?: { readonly model: readonly string[] };
    /** Tokens the vendor reports for the session. Cache tokens are not in the input count. */
    readonly usage?: { readonly input_tokens: number; readonly output_tokens: number };
  };
  /** The organisation or tenant the source reported, where it did. It is part of the document ID. */
  readonly organization?: { readonly id: string };
  /** `poc-mock` where the source's records were generated, so nothing from a fixture reads as collected. */
  readonly tags?: readonly string[];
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
    /** The session ID a source gave, as given. A launch has one only where Defend carried it. Read it with `getSessionId`. */
    readonly id?: string;
    /** What the group is, as its source says. Counts never add two kinds together. */
    readonly kind: SessionKind;
    /** Which sources contributed. The page's Seen by column and the approval rules filter on it. */
    readonly sources: readonly SessionSource[];
    /** The root record of each contributing source, beside `sources`. */
    readonly source_refs?: Readonly<Partial<Record<SessionSource, SourceRef>>>;
    /** The launch was headless. Absent unless a source saw how it started: only Defend does. */
    readonly headless?: boolean;
    /** The source authenticated the caller, so `requester_email` is who asked. Absent where the source only recorded an account. */
    readonly requester_authenticated?: boolean;
    /** The service account a hosted runtime executed as. Absent for a local tool. */
    readonly runtime_account?: string;
    /** Who created the agent's definition. It is never taken for the requester of a session. */
    readonly creator?: string;
    /** The tools the session used, as the source observed them. A tool the agent was configured with and never ran is not here. */
    readonly tool_names?: readonly string[];
    /** Permission prompts were off. Absent unless a source established it, either way. */
    readonly permission_prompts_off?: boolean;
    /** Prompts the source reported. Absent where the source cannot see a prompt. */
    readonly prompts?: number;
    readonly tool_calls?: number;
    /** Commands the session ran. Absent where no source named any. */
    readonly commands?: number;
    readonly command_names?: readonly string[];
    /** The account email as a source reported it. Absent when none did. */
    readonly requester_email?: string;
    /** The lower-cased part of the requester's email after the `@`, so a list of company domains can be matched exactly. */
    readonly requester_domain?: string;
    /** The first prompt, cut at 2,000 characters. Absent when the source didn't send prompt text. */
    readonly first_prompt?: string;
    /** Model requests the vendor's telemetry reported. Absent when it reported none. */
    readonly requests?: number;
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
    organization: { properties: { id: { type: 'keyword' } } },
    tags: { type: 'keyword' },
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
        kind: { type: 'keyword' },
        sources: { type: 'keyword' },
        // Not searched: the page reads a summary by its group, and a ref opens the source record.
        source_refs: { type: 'object', enabled: false },
        headless: { type: 'boolean' },
        permission_prompts_off: { type: 'boolean' },
        prompts: { type: 'integer' },
        tool_calls: { type: 'integer' },
        commands: { type: 'integer' },
        command_names: { type: 'keyword' },
        requester_email: { type: 'keyword' },
        requester_authenticated: { type: 'boolean' },
        runtime_account: { type: 'keyword' },
        creator: { type: 'keyword' },
        tool_names: { type: 'keyword' },
        requester_domain: { type: 'keyword' },
        first_prompt: { type: 'keyword', ignore_above: MAX_FIRST_PROMPT_LENGTH + 100 },
        requests: { type: 'integer' },
        files_outside_working_directory: { type: 'integer' },
        network_destinations: { type: 'integer' },
      },
    },
  },
} as const;

/** The group's native ID of a summary. Every read of the ID goes through here. */
export const getSessionId = (summary: AiAgentSessionSummary): string | undefined =>
  summary.ai_agent_session.id;

/** The ID fields of a summary, for the group's native ID and the sources that contributed. */
export const buildSessionIdFields = (
  sessionId: string | undefined,
  kind: SessionKind,
  sources: readonly SessionSource[],
  sourceRefs?: Readonly<Partial<Record<SessionSource, SourceRef>>>
): Pick<AiAgentSessionSummary['ai_agent_session'], 'id' | 'kind' | 'sources' | 'source_refs'> => ({
  ...(sessionId !== undefined && { id: sessionId }),
  kind,
  sources,
  ...(sourceRefs && Object.keys(sourceRefs).length > 0 && { source_refs: sourceRefs }),
});
