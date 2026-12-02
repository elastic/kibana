/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import { getAiAgentSessionIndex } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import { SET_UNMAPPED_NULLIFY } from '../../home/entities_grid/queries/esql';
import { SESSION_COLUMNS } from '../sessions/session_records';

/** The most sessions the Sessions tab lists. The newest come first, and the window is 30 days. */
export const SESSION_LIST_MAX_ROWS = 500;

const inWindow = (from: string): string => `event.start >= ${escapeStringValue(from)}`;

/** Every session in the window, newest first. */
export const buildSessionListQuery = (namespace: string, from: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getAiAgentSessionIndex(namespace)}`,
    `| WHERE ${inWindow(from)}`,
    '| SORT event.start DESC',
    `| LIMIT ${SESSION_LIST_MAX_ROWS}`,
    `| KEEP ${SESSION_COLUMNS.join(', ')}`,
  ].join('\n');

/** One agent's sessions in the window, newest first. */
export const buildAgentSessionsQuery = (namespace: string, agentId: string, from: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getAiAgentSessionIndex(namespace)}`,
    `| WHERE gen_ai.agent.id == ${escapeStringValue(agentId)} AND ${inWindow(from)}`,
    '| SORT event.start DESC',
    `| LIMIT ${SESSION_LIST_MAX_ROWS}`,
    `| KEEP ${SESSION_COLUMNS.join(', ')}`,
  ].join('\n');

/**
 * Per agent and host: the sessions in the window, how many were launches and how many unattended,
 * the newest, and which sources saw them. A session only telemetry saw has no host, and is one
 * group of its own. A session with no agent ID falls in the group with no agent, which the page
 * leaves out of the Agents list.
 */
export const buildAgentSessionStatsQuery = (namespace: string, from: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getAiAgentSessionIndex(namespace)}`,
    `| WHERE ${inWindow(from)}`,
    '| EVAL unattended = CASE(process.interactive == true, 0, process.entry_leader.entry_meta.type IS NOT NULL, 1, 0)',
    '| EVAL is_launch = CASE(ai_agent_session.id IS NULL, 1, 0)',
    '| STATS sessions = COUNT(*), launches = SUM(is_launch), unattended = SUM(unattended),',
    '    last_session = MAX(event.start), sources = VALUES(ai_agent_session.sources),',
    '    host_name = MAX(host.name) BY agent_id = gen_ai.agent.id, host_id = host.id',
    '| LIMIT 10000',
  ].join('\n');
