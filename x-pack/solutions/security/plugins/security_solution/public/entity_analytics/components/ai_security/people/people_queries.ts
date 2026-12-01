/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getEntityAlias,
  SET_UNMAPPED_NULLIFY,
  toList,
} from '../../home/entities_grid/queries/esql';
import {
  getClaudeCodeOtelIndex,
  getCursorAuditIndex,
  PEOPLE_MAX_ROWS,
  PERSON_SESSIONS_MAX_ROWS,
  SESSIONS_WINDOW_DAYS,
} from '../constants';
import { firstString, toNumber, toRiskLevel, toStringArray } from '../utils';
import type { ClaudeCodeUsage, CursorAuditUsage, PersonSession, PersonUserRow } from './types';

type EsqlRecord = Record<string, unknown>;

const IN_WINDOW = `@timestamp >= NOW() - ${SESSIONS_WINDOW_DAYS} days`;

const CONVERSATION_ID = 'COALESCE(gen_ai.conversation.id, claude_code.events.session.id)';
const EVENT_NAME = 'COALESCE(claude_code.events.event.name, event.action)';

/** Claude Code sessions and prompts per account email, from the space's telemetry. */
export const buildClaudeCodeUsageQuery = (namespace: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getClaudeCodeOtelIndex(namespace)}`,
    `| WHERE ${IN_WINDOW} AND user.email IS NOT NULL`,
    `| EVAL email = TO_LOWER(user.email), conversation_id = ${CONVERSATION_ID},`,
    `    is_prompt = CASE(${EVENT_NAME} == "user_prompt", 1, 0)`,
    '| STATS sessions = COUNT_DISTINCT(conversation_id), prompts = SUM(is_prompt),',
    '    last_active = MAX(@timestamp) BY email',
    '| SORT last_active DESC',
    `| LIMIT ${PEOPLE_MAX_ROWS}`,
  ].join('\n');

/**
 * Accounts that acted in Cursor's audit log. `user.email` is the signed-in actor, so someone who
 * was only invited or removed (`user.target.email`) doesn't count as using Cursor.
 */
export const buildCursorAuditUsageQuery = (namespace: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getCursorAuditIndex(namespace)}`,
    `| WHERE ${IN_WINDOW} AND user.email IS NOT NULL`,
    '    AND (event.outcome IS NULL OR event.outcome != "failure")',
    '| EVAL email = TO_LOWER(user.email)',
    '| STATS events = COUNT(*), last_active = MAX(@timestamp) BY email',
    '| SORT last_active DESC',
    `| LIMIT ${PEOPLE_MAX_ROWS}`,
  ].join('\n');

const PERSON_ROW_COLUMNS = [
  'entity.id',
  'entity.name',
  'user.email',
  'user.full_name',
  'entity.relationships.resolution.resolved_to',
  'entity.attributes.watchlists',
  'entity.risk.calculated_level',
  'entity.risk.calculated_score_norm',
] as const;

/**
 * Stored user rows that carry one of the emails, or have one of the IDs. Emails match without
 * case, because telemetry and an IdP can spell one address differently.
 */
export const buildPeopleUserRowsQuery = (
  spaceId: string,
  {
    emails,
    entityIds,
  }: { readonly emails: readonly string[]; readonly entityIds: readonly string[] }
): string | undefined => {
  const conditions = [
    ...(emails.length > 0 ? [`email IN (${toList(emails)})`] : []),
    ...(entityIds.length > 0 ? [`entity.id IN (${toList(entityIds)})`] : []),
  ];
  if (conditions.length === 0) return undefined;
  return [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getEntityAlias(spaceId)}`,
    '| WHERE entity.EngineMetadata.Type == "user"',
    '| EVAL email = user.email',
    '| MV_EXPAND email',
    '| EVAL email = TO_LOWER(email)',
    `| WHERE ${conditions.join(' OR ')}`,
    `| KEEP ${PERSON_ROW_COLUMNS.join(', ')}`,
    `| LIMIT ${PEOPLE_MAX_ROWS * 5}`,
  ].join('\n');
};

/** One person's Claude Code sessions, newest first, with what the telemetry says they did. */
export const buildPersonSessionsQuery = (namespace: string, emails: readonly string[]): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getClaudeCodeOtelIndex(namespace)}`,
    `| WHERE ${IN_WINDOW} AND TO_LOWER(user.email) IN (${toList(emails)})`,
    `| EVAL conversation_id = ${CONVERSATION_ID}, event_name = ${EVENT_NAME},`,
    '    prompt = COALESCE(TO_STRING(gen_ai.input.messages), claude_code.events.prompt_text)',
    '| WHERE conversation_id IS NOT NULL',
    '| EVAL is_prompt = CASE(event_name == "user_prompt", 1, 0),',
    '    is_tool_call = CASE(event_name == "tool_result", 1, 0)',
    '| STATS started_at = MIN(@timestamp), last_event_at = MAX(@timestamp),',
    '    prompts = SUM(is_prompt), tool_calls = SUM(is_tool_call),',
    '    tools = MV_SLICE(VALUES(gen_ai.tool.name), 0, 9),',
    '    sample_prompt = MV_FIRST(VALUES(prompt))',
    '  BY conversation_id',
    '| SORT started_at DESC',
    `| LIMIT ${PERSON_SESSIONS_MAX_ROWS}`,
  ].join('\n');

export const toClaudeCodeUsage = (row: EsqlRecord): ClaudeCodeUsage | undefined => {
  const email = firstString(row.email);
  if (!email) return undefined;
  return {
    email,
    sessions: toNumber(row.sessions) ?? 0,
    prompts: toNumber(row.prompts) ?? 0,
    lastActive: firstString(row.last_active),
  };
};

export const toCursorAuditUsage = (row: EsqlRecord): CursorAuditUsage | undefined => {
  const email = firstString(row.email);
  if (!email) return undefined;
  return {
    email,
    events: toNumber(row.events) ?? 0,
    lastActive: firstString(row.last_active),
  };
};

export const toPersonUserRow = (row: EsqlRecord): PersonUserRow | undefined => {
  const entityId = firstString(row['entity.id']);
  if (!entityId) return undefined;
  return {
    entityId,
    name: firstString(row['user.full_name']) ?? firstString(row['entity.name']),
    emails: toStringArray(row['user.email']),
    resolvedTo: toStringArray(row['entity.relationships.resolution.resolved_to']),
    watchlistIds: toStringArray(row['entity.attributes.watchlists']),
    riskLevel: toRiskLevel(row['entity.risk.calculated_level']),
    riskScore: toNumber(row['entity.risk.calculated_score_norm']),
  };
};

export const toPersonSession = (row: EsqlRecord): PersonSession | undefined => {
  const sessionId = firstString(row.conversation_id);
  if (!sessionId) return undefined;
  return {
    sessionId,
    startedAt: firstString(row.started_at),
    lastEventAt: firstString(row.last_event_at),
    prompts: toNumber(row.prompts) ?? 0,
    toolCalls: toNumber(row.tool_calls) ?? 0,
    tools: toStringArray(row.tools),
    samplePrompt: firstString(row.sample_prompt),
  };
};
