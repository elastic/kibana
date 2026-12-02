/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SESSION_ID_FIELD,
  SESSION_SOURCES_FIELD,
} from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import { firstString, toBoolean, toNumber, toStringArray } from '../utils';

/** A session summary, flattened for the page. See `AiAgentSessionSummary` for the stored shape. */
export interface SessionRecord {
  /** The vendor's session ID, or the launch's root process ID where the vendor has none. */
  /** What the row is keyed by: the vendor's session ID, or the launch's root process. */
  readonly id: string;
  /** The vendor's session ID, which alerts, telemetry and Defend all hold. Absent for a Defend launch. */
  readonly vendorSessionId?: string;
  readonly sources: readonly string[];
  readonly start: string;
  /** Absent while the session is running, and absent for one only telemetry has seen end. */
  readonly end?: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly hostId?: string;
  readonly hostName?: string;
  readonly userName?: string;
  /** The launch's root process, which the install flyout opens a session by. */
  readonly processEntityId?: string;
  readonly interactive?: boolean;
  readonly launchType?: string;
  readonly headless: boolean;
  readonly permissionPromptsOff: boolean;
  readonly prompts: number;
  readonly toolCalls: number;
  readonly commands: number;
  readonly commandNames: readonly string[];
}

export const SESSION_COLUMNS = [
  SESSION_ID_FIELD,
  SESSION_SOURCES_FIELD,
  'event.start',
  'event.end',
  'gen_ai.agent.id',
  'gen_ai.agent.name',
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
] as const;

export const toSessionRecord = (row: Record<string, unknown>): SessionRecord | undefined => {
  const vendorSessionId = firstString(row[SESSION_ID_FIELD]);
  const processEntityId = firstString(row['process.entity_id']);
  const id = vendorSessionId ?? processEntityId;
  const start = firstString(row['event.start']);
  const agentId = firstString(row['gen_ai.agent.id']);
  if (!id || !start || !agentId) return undefined;
  return {
    id,
    vendorSessionId,
    sources: toStringArray(row[SESSION_SOURCES_FIELD]),
    start,
    end: firstString(row['event.end']),
    agentId,
    agentName: firstString(row['gen_ai.agent.name']) ?? '',
    hostId: firstString(row['host.id']),
    hostName: firstString(row['host.name']),
    userName: firstString(row['user.name']),
    processEntityId,
    interactive: toBoolean(row['process.interactive']),
    launchType: firstString(row['process.entry_leader.entry_meta.type']),
    headless: toBoolean(row['ai_agent_session.headless']) ?? false,
    permissionPromptsOff: toBoolean(row['ai_agent_session.permission_prompts_off']) ?? false,
    prompts: toNumber(row['ai_agent_session.prompts']) ?? 0,
    toolCalls: toNumber(row['ai_agent_session.tool_calls']) ?? 0,
    commands: toNumber(row['ai_agent_session.commands']) ?? 0,
    commandNames: toStringArray(row['ai_agent_session.command_names']),
  };
};

/** Nobody at the keyboard: a scheduled or scripted launch. An interactive one isn't. */
export const isUnattended = ({ interactive, launchType }: SessionRecord): boolean =>
  interactive !== true && launchType !== undefined;

/** A row with no vendor session ID is a launch: a process tree seen by Elastic Defend, not a conversation. */
export const isLaunch = ({ vendorSessionId }: SessionRecord): boolean => !vendorSessionId;

/** A session both Elastic Defend and the vendor's telemetry reported, joined by its session ID. */
export const isJoinedBySessionId = ({ vendorSessionId, sources }: SessionRecord): boolean =>
  !!vendorSessionId && sources.length > 1;
