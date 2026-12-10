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

/** Reads fields the index doesn't map from the document's `_source`. */
const SESSION_ALERTS_LOAD_UNMAPPED = 'SET unmapped_fields="load";';

/**
 * The alerts in the window that came from an agent's session, read from the alert's own source:
 * the session ID (`claude_code.events.session.id` on a telemetry alert, `process.ai_agent.session_id` on a
 * Defend alert, `ai_agent_session.id` on an approval alert) or, for a Defend launch with no vendor ID, the
 * process. None of these is a mapped field on the alerts index, so the query loads them from the
 * alert's `_source`. It never reads an Entity Store stamp (`kibana.alert.entity.id`), so a space
 * without the store finds the same alerts. The stamp is returned too, so the two routes can be compared.
 */
export const buildSessionAlertsQuery = (namespace: string, from: string): string =>
  [
    SESSION_ALERTS_LOAD_UNMAPPED,
    `FROM ${getAlertsIndex(namespace)} METADATA _id, _index`,
    `| WHERE ${inRange(from)}`,
    '| EVAL vendor_session_id = COALESCE(process.ai_agent.session_id, claude_code.events.session.id, ai_agent_session.id)',
    // An alert an approval rule makes is built from a session summary, which has `gen_ai.agent.name` and the session ID.
    '| WHERE vendor_session_id IS NOT NULL OR process.ai_agent.name IS NOT NULL OR gen_ai.agent.name IS NOT NULL',
    '| KEEP @timestamp, _id, _index, kibana.alert.original_time, kibana.alert.workflow_status,',
    '    kibana.alert.severity, kibana.alert.risk_score, kibana.alert.rule.name,',
    '    kibana.alert.rule.uuid, kibana.alert.entity.id, kibana.alert.ancestors.id,',
    '    process.entity_id, process.parent.entity_id, process.Ext.ancestry, process.name,',
    '    user.name, tags, vendor_session_id, rule.name, claude_code.events.event.name,',
    '    claude_code.events.prompt.id, gen_ai.tool.call.id',
    '| SORT @timestamp DESC',
    `| LIMIT ${SESSION_ALERTS_MAX}`,
  ].join('\n');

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
