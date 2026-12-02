/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getAlertsIndex,
  SET_UNMAPPED_NULLIFY,
  toList,
} from '../../home/entities_grid/queries/esql';
import { getClaudeCodeOtelIndex, getEndpointProcessIndex } from '../constants';
import { inRange } from '../../../../../common/entity_analytics/ai_security/activity/own_process_queries';

/** The most alerts the Sessions tab reads. */
export const SESSION_ALERTS_MAX = 1000;

/**
 * The alerts stamped to an agent in the window. The alerts index doesn't map the session ID of
 * either source, so the next two reads find it from the alert's source event (telemetry) or its
 * process (Defend).
 */
export const buildSessionAlertsQuery = (namespace: string, from: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getAlertsIndex(namespace)} METADATA _id, _index`,
    `| WHERE ${inRange(from)}`,
    '| MV_EXPAND kibana.alert.entity.id',
    '| WHERE STARTS_WITH(kibana.alert.entity.id, "ai_agent:")',
    '| KEEP @timestamp, _id, _index, kibana.alert.original_time, kibana.alert.workflow_status,',
    '    kibana.alert.severity, kibana.alert.risk_score, kibana.alert.rule.name,',
    '    kibana.alert.rule.uuid, kibana.alert.entity.id, kibana.alert.ancestors.id,',
    '    process.entity_id, process.parent.entity_id, process.Ext.ancestry',
    '| SORT @timestamp DESC',
    `| LIMIT ${SESSION_ALERTS_MAX}`,
  ].join('\n');

/** The Claude Code session of each source event, for the alerts a telemetry rule made. */
export const buildTelemetryAlertSessionsQuery = (
  namespace: string,
  sourceEventIds: readonly string[]
): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getClaudeCodeOtelIndex(namespace)} METADATA _id`,
    `| WHERE _id IN (${toList(sourceEventIds)})`,
    '| EVAL conversation_id = COALESCE(gen_ai.conversation.id, claude_code.events.session.id)',
    '| KEEP _id, conversation_id, claude_code.events.event.name, process.command_line,',
    '    claude_code.events.prompt_text, claude_code.events.from_mode, claude_code.events.to_mode,',
    '    claude_code.events.server_name',
  ].join('\n');

/** The session Defend tagged each alerting process with, and its command line. */
export const buildDefendAlertSessionsQuery = (
  namespace: string,
  processEntityIds: readonly string[]
): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getEndpointProcessIndex(namespace)}`,
    `| WHERE process.entity_id IN (${toList(processEntityIds)})`,
    '| STATS session_id = MIN(process.ai_agent.session_id), command = MIN(process.command_line)',
    '    BY process.entity_id',
  ].join('\n');
