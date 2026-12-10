/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import { getClaudeCodeOtelIndex } from '../../../../../../common/entity_analytics/ai_security/activity/constants';
import {
  firstString,
  toNumber,
  toStringArray,
} from '../../../../../../common/entity_analytics/ai_security/activity/esql_values';
import {
  inRange,
  SET_UNMAPPED_NULLIFY,
} from '../../../../../../common/entity_analytics/ai_security/activity/own_process_queries';
import {
  normaliseClaudeCodeSession,
  type ClaudeCodeEvent,
} from '../../../../../../common/entity_analytics/ai_security/sessions/readers/claude_code';
import { esqlRecords } from '../read_session_inputs';
import type { NormalisedGroup } from '../../../../../../common/entity_analytics/ai_security/sessions/readers/types';
import type { SourceReader } from './types';

const LIMIT = 10_000;
const IDS_PER_QUERY = 500;
const CONVERSATION =
  '| EVAL conversation_id = COALESCE(gen_ai.conversation.id, claude_code.events.session.id)';

const chunks = <T>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/**
 * Claude Code's OpenTelemetry stream. A group is a conversation: the session ID the vendor sends,
 * which Defend carries on a launch of the tool, so the two join exactly.
 */
export const claudeCodeReader: SourceReader<ClaudeCodeEvent[]> = {
  source: 'claude_code',
  endpointLink: { agentName: 'claude_code' },

  discoverChanged: async ({ esClient, namespace, signal }, since) =>
    (
      await esqlRecords(
        esClient,
        [
          SET_UNMAPPED_NULLIFY,
          `FROM ${getClaudeCodeOtelIndex(namespace)}`,
          `| WHERE ${inRange(since)}`,
          CONVERSATION,
          '| WHERE conversation_id IS NOT NULL',
          '| STATS events = COUNT(*) BY conversation_id',
          `| LIMIT ${LIMIT}`,
        ].join('\n'),
        signal
      )
    ).flatMap((row) => firstString(row.conversation_id) ?? []),

  readGroups: async ({ esClient, namespace, signal }, nativeIds) => {
    const bySession = new Map<string, ClaudeCodeEvent[]>();
    for (const batch of chunks(nativeIds, IDS_PER_QUERY)) {
      const rows = await esqlRecords(
        esClient,
        [
          SET_UNMAPPED_NULLIFY,
          `FROM ${getClaudeCodeOtelIndex(namespace)} METADATA _id, _index`,
          CONVERSATION,
          `| WHERE conversation_id IN (${batch.map(escapeStringValue).join(', ')})`,
          '| EVAL event_name = COALESCE(claude_code.events.event.name, event.action),',
          '    prompt = COALESCE(TO_STRING(gen_ai.input.messages), claude_code.events.prompt_text)',
          '| KEEP _id, _index, @timestamp, conversation_id, event_name, gen_ai.tool.name, process.command_line,',
          '    claude_code.events.to_mode, user.email, organization.id, prompt, gen_ai.request.model,',
          '    gen_ai.usage.input_tokens, gen_ai.usage.output_tokens',
          '| SORT @timestamp ASC',
          `| LIMIT ${LIMIT}`,
        ].join('\n'),
        signal
      );
      rows.forEach((row) => {
        const sessionId = firstString(row.conversation_id);
        const timestamp = firstString(row['@timestamp']);
        if (!sessionId || !timestamp) return;
        bySession.set(sessionId, [
          ...(bySession.get(sessionId) ?? []),
          {
            id: firstString(row._id),
            index: firstString(row._index),
            timestamp,
            sessionId,
            eventName: firstString(row.event_name),
            toolName: firstString(row['gen_ai.tool.name']),
            commandLine: firstString(row['process.command_line']),
            toMode: firstString(row['claude_code.events.to_mode']),
            email: firstString(row['user.email']),
            organizationId: firstString(row['organization.id']),
            promptText: firstString(row.prompt),
            model: firstString(row['gen_ai.request.model']),
            inputTokens: toNumber(row['gen_ai.usage.input_tokens']),
            outputTokens: toNumber(row['gen_ai.usage.output_tokens']),
          },
        ]);
      });
    }
    return bySession;
  },

  readGroupFacts: async (context, { since, from, to, nativeIds }) => {
    const { esClient, namespace, signal } = context;
    const matchingIds = (ids: readonly string[]) =>
      ids.length ? `conversation_id IN (${ids.map(escapeStringValue).join(', ')})` : 'false';
    const batches = since ? [nativeIds] : chunks(nativeIds, IDS_PER_QUERY);
    const facts: NormalisedGroup[] = [];
    for (const ids of batches) {
      const rows = await esqlRecords(
        esClient,
        [
          SET_UNMAPPED_NULLIFY,
          `FROM ${getClaudeCodeOtelIndex(namespace)}`,
          CONVERSATION,
          '| WHERE conversation_id IS NOT NULL',
          ...(!since ? [`| WHERE ${matchingIds(ids)}`] : []),
          '| STATS start = MIN(@timestamp), end = MAX(@timestamp), emails = VALUES(user.email) BY conversation_id',
          ...(since ? [`| WHERE end >= ${escapeStringValue(since)} OR ${matchingIds(ids)}`] : []),
          ...(from ? [`| WHERE start >= ${escapeStringValue(from)}`] : []),
          ...(to ? [`| WHERE start <= ${escapeStringValue(to)}`] : []),
          `| LIMIT ${LIMIT}`,
        ].join('\n'),
        signal
      );
      const ambiguous: string[] = [];
      for (const row of rows) {
        const nativeId = firstString(row.conversation_id);
        const start = firstString(row.start);
        const end = firstString(row.end);
        const emails = toStringArray(row.emails);
        if (nativeId && start && end) {
          if (emails.length > 1) {
            ambiguous.push(nativeId);
          } else {
            facts.push({
              source: 'claude_code',
              kind: 'conversation',
              toolName: 'claude_code',
              nativeId,
              endpointLink: { agentName: 'claude_code' },
              facts: { start, end, ...(emails[0] && { requesterEmail: emails[0] }) },
            });
          }
        }
      }
      // The full reader arbitrates conflicting emails in source timestamp order.
      const raw = await claudeCodeReader.readGroups(context, ambiguous);
      for (const events of raw.values()) {
        const group = normaliseClaudeCodeSession(events);
        if (group) facts.push(group);
      }
    }
    return facts;
  },

  normalise: normaliseClaudeCodeSession,
};
