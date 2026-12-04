/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SESSION_ID_FIELD,
  SESSION_SOURCES_FIELD,
  type AiAgentSessionSummary,
  type SessionKind,
} from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import { RUNNING_CAP_MS } from '../../../../../common/entity_analytics/ai_security/activity/session_rules';
import { firstString, toBoolean, toNumber, toStringArray } from '../utils';

/** A session summary, flattened for the page. See `AiAgentSessionSummary` for the stored shape. */
export interface SessionRecord {
  /** The vendor's session ID, or the launch's root process ID where the vendor has none. */
  /** What the row is keyed by: the vendor's session ID, or the launch's root process. */
  readonly id: string;
  /** The vendor's session ID, which alerts, telemetry and Defend all hold. Absent for a Defend launch. */
  readonly vendorSessionId?: string;
  /** What the summary is, as its source says. */
  readonly kind: SessionKind;
  readonly sources: readonly string[];
  readonly start: string;
  /** Absent while the session is running, and absent for one only telemetry has seen end. */
  readonly end?: string;
  /** Absent when no source reported the account (an API key customer), so nothing names an agent. */
  readonly agentId?: string;
  readonly agentName: string;
  /** The account email as a source reported it. */
  readonly requesterEmail?: string;
  /** The source's records were generated (`poc-mock`), not collected. */
  readonly isMock?: boolean;
  readonly requesterAuthenticated?: boolean;
  readonly runtimeAccount?: string;
  readonly hostedService?: string;
  readonly creator?: string;
  /** Tools the session used, as the source observed them. */
  readonly toolNames?: readonly string[];
  /** The first prompt, cut at 2,000 characters. Absent when the vendor sent no prompt text. */
  readonly firstPrompt?: string;
  readonly models?: readonly string[];
  readonly requests?: number;
  /** Absent when the vendor reported no model request. */
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  /** Absent when no Defend launch saw the session. */
  readonly filesOutside?: number;
  readonly networkDestinations?: number;
  readonly hostId?: string;
  readonly hostName?: string;
  readonly userName?: string;
  /** The launch's root process, which the install flyout opens a session by. */
  readonly processEntityId?: string;
  readonly interactive?: boolean;
  readonly launchType?: string;
  /** Absent where no source saw how the session started. */
  readonly headless?: boolean;
  readonly permissionPromptsOff?: boolean;
  /** Absent where no source could see them. A zero here is an observation. */
  readonly prompts?: number;
  readonly toolCalls?: number;
  readonly commands?: number;
  readonly commandNames?: readonly string[];
}

export const SESSION_COLUMNS = [
  SESSION_ID_FIELD,
  SESSION_SOURCES_FIELD,
  'ai_agent_session.kind',
  'tags',
  'event.start',
  'event.end',
  'gen_ai.agent.id',
  'gen_ai.agent.name',
  'gen_ai.request.model',
  'gen_ai.usage.input_tokens',
  'gen_ai.usage.output_tokens',
  'host.id',
  'host.name',
  'user.name',
  'process.entity_id',
  'process.interactive',
  'process.entry_leader.entry_meta.type',
  'ai_agent_session.headless',
  'ai_agent_session.permission_prompts_off',
  'ai_agent_session.prompts',
  'ai_agent_session.tool_calls',
  'ai_agent_session.commands',
  'ai_agent_session.command_names',
  'ai_agent_session.requester_email',
  'ai_agent_session.requester_authenticated',
  'ai_agent_session.runtime_account',
  'ai_agent_session.creator',
  'ai_agent_session.tool_names',
  'ai_agent_session.first_prompt',
  'ai_agent_session.requests',
  'ai_agent_session.files_outside_working_directory',
  'ai_agent_session.network_destinations',
] as const;

const KINDS: readonly SessionKind[] = [
  'conversation',
  'agent_run',
  'mcp_connection',
  'endpoint_launch',
];

const toSessionKind = (value: unknown): SessionKind | undefined => {
  const kind = firstString(value);
  return KINDS.find((candidate) => candidate === kind);
};

/** A summary the sessions route returned, as the flat row `toSessionRecord` reads. */
export const summaryToRow = (summary: AiAgentSessionSummary): Record<string, unknown> => {
  const { ai_agent_session: session, gen_ai: genAi } = summary;
  return {
    [SESSION_ID_FIELD]: session.id,
    [SESSION_SOURCES_FIELD]: session.sources,
    'ai_agent_session.kind': session.kind,
    tags: summary.tags,
    'event.start': summary.event.start,
    'event.end': summary.event.end,
    'gen_ai.agent.id': genAi.agent.id,
    'gen_ai.agent.name': genAi.agent.name,
    'gen_ai.request.model': genAi.request?.model,
    'gen_ai.usage.input_tokens': genAi.usage?.input_tokens,
    'gen_ai.usage.output_tokens': genAi.usage?.output_tokens,
    'host.id': summary.host?.id,
    'host.name': summary.host?.name,
    'user.name': summary.user?.name,
    'process.entity_id': summary.process?.entity_id,
    'process.interactive': summary.process?.interactive,
    'process.entry_leader.entry_meta.type': summary.process?.entry_leader?.entry_meta?.type,
    'ai_agent_session.headless': session.headless,
    'ai_agent_session.permission_prompts_off': session.permission_prompts_off,
    'ai_agent_session.prompts': session.prompts,
    'ai_agent_session.tool_calls': session.tool_calls,
    'ai_agent_session.commands': session.commands,
    'ai_agent_session.command_names': session.command_names,
    'ai_agent_session.requester_email': session.requester_email,
    'ai_agent_session.requester_authenticated': session.requester_authenticated,
    'ai_agent_session.runtime_account': session.runtime_account,
    'ai_agent_session.creator': session.creator,
    'ai_agent_session.tool_names': session.tool_names,
    'ai_agent_session.first_prompt': session.first_prompt,
    'ai_agent_session.requests': session.requests,
    'ai_agent_session.files_outside_working_directory': session.files_outside_working_directory,
    'ai_agent_session.network_destinations': session.network_destinations,
  };
};

export const toSessionRecord = (row: Record<string, unknown>): SessionRecord | undefined => {
  const vendorSessionId = firstString(row[SESSION_ID_FIELD]);
  const processEntityId = firstString(row['process.entity_id']);
  const id = vendorSessionId ?? processEntityId;
  const start = firstString(row['event.start']);
  const agentId = firstString(row['gen_ai.agent.id']);
  const kind = toSessionKind(row['ai_agent_session.kind']);
  if (!id || !start || !kind) return undefined;
  return {
    id,
    vendorSessionId,
    kind,
    sources: toStringArray(row[SESSION_SOURCES_FIELD]),
    start,
    end: firstString(row['event.end']),
    agentId,
    agentName: firstString(row['gen_ai.agent.name']) ?? '',
    requesterEmail: firstString(row['ai_agent_session.requester_email']),
    isMock: toStringArray(row.tags).includes('poc-mock') || undefined,
    requesterAuthenticated: toBoolean(row['ai_agent_session.requester_authenticated']),
    runtimeAccount: firstString(row['ai_agent_session.runtime_account']),
    creator: firstString(row['ai_agent_session.creator']),
    toolNames:
      row['ai_agent_session.tool_names'] == null
        ? undefined
        : toStringArray(row['ai_agent_session.tool_names']),
    firstPrompt: firstString(row['ai_agent_session.first_prompt']),
    models:
      row['gen_ai.request.model'] == null ? undefined : toStringArray(row['gen_ai.request.model']),
    requests: toNumber(row['ai_agent_session.requests']),
    inputTokens: toNumber(row['gen_ai.usage.input_tokens']),
    outputTokens: toNumber(row['gen_ai.usage.output_tokens']),
    filesOutside: toNumber(row['ai_agent_session.files_outside_working_directory']),
    networkDestinations: toNumber(row['ai_agent_session.network_destinations']),
    hostId: firstString(row['host.id']),
    hostName: firstString(row['host.name']),
    userName: firstString(row['user.name']),
    processEntityId,
    interactive: toBoolean(row['process.interactive']),
    launchType: firstString(row['process.entry_leader.entry_meta.type']),
    headless: toBoolean(row['ai_agent_session.headless']),
    permissionPromptsOff: toBoolean(row['ai_agent_session.permission_prompts_off']),
    prompts: toNumber(row['ai_agent_session.prompts']),
    toolCalls: toNumber(row['ai_agent_session.tool_calls']),
    commands: toNumber(row['ai_agent_session.commands']),
    commandNames:
      row['ai_agent_session.command_names'] == null
        ? undefined
        : toStringArray(row['ai_agent_session.command_names']),
  };
};

/** Nobody at the keyboard: a scheduled or scripted launch. An interactive one isn't. */
export const isUnattended = ({ interactive, launchType }: SessionRecord): boolean =>
  interactive !== true && launchType !== undefined;

/** A launch is a process tree seen by Elastic Defend that no source's group joined. It is not a conversation. */
export const isLaunch = ({ kind }: SessionRecord): boolean => kind === 'endpoint_launch';

/** A session both Elastic Defend and the vendor's telemetry reported, joined by its session ID. */
export const isJoinedBySessionId = ({ vendorSessionId, sources }: SessionRecord): boolean =>
  !!vendorSessionId && sources.length > 1;

/** A session with no end record counts as running only while its start is this recent. */
export const isRecent = (start: string, now: number = Date.now()): boolean =>
  now - new Date(start).getTime() < RUNNING_CAP_MS;
