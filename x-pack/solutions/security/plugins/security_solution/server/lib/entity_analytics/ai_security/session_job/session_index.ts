/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import {
  AI_AGENT_SESSION_MAPPINGS,
  getAiAgentSessionIndex,
  getSessionDocId,
  SESSION_ID_FIELD,
  SESSION_RETENTION_DAYS,
  type AiAgentSessionSummary,
} from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';

const WRITE_CHUNK_SIZE = 1_000;

/**
 * Creates the space's session index on first use. It is hidden, and only the maintainer writes it.
 * Returns whether it made the index, which means every session in the window has to be read.
 */
export const ensureSessionIndex = async (
  esClient: ElasticsearchClient,
  namespace: string
): Promise<boolean> => {
  const index = getAiAgentSessionIndex(namespace);
  if (await esClient.indices.exists({ index })) {
    // An index an earlier version made has the strict mapping of that version. Adding fields is safe to repeat.
    await esClient.indices.putMapping({
      index,
      properties: AI_AGENT_SESSION_MAPPINGS.properties as never,
    });
    return false;
  }
  try {
    await esClient.indices.create({
      index,
      settings: { hidden: true, number_of_shards: 1, auto_expand_replicas: '0-1' },
      mappings: AI_AGENT_SESSION_MAPPINGS as never,
    });
    return true;
  } catch (error) {
    // A parallel run made it first.
    if (!/resource_already_exists/.test((error as Error).message)) throw error;
    return false;
  }
};

/** Writes each summary whole over the last one for its document ID, so a rerun counts nothing twice. */
export const writeSessions = async (
  esClient: ElasticsearchClient,
  namespace: string,
  summaries: readonly AiAgentSessionSummary[]
): Promise<{ written: number; failed: number }> => {
  const index = getAiAgentSessionIndex(namespace);
  const ingested = new Date().toISOString();
  let failed = 0;
  for (let start = 0; start < summaries.length; start += WRITE_CHUNK_SIZE) {
    const chunk = summaries.slice(start, start + WRITE_CHUNK_SIZE);
    const response = await esClient.bulk({
      refresh: false,
      operations: chunk.flatMap((doc) => [
        { index: { _index: index, _id: getSessionDocId(doc) } },
        { ...doc, event: { ...doc.event, ingested } },
      ]),
    });
    failed += response.items.filter((item) => item.index?.error).length;
  }
  return { written: summaries.length - failed, failed };
};

/** Removes sessions that started more than the retention period ago. */
export const pruneSessions = async (
  esClient: ElasticsearchClient,
  namespace: string,
  now: number
): Promise<void> => {
  await esClient.deleteByQuery({
    index: getAiAgentSessionIndex(namespace),
    refresh: true,
    ignore_unavailable: true,
    query: {
      range: {
        'event.start': {
          lt: new Date(now - SESSION_RETENTION_DAYS * 24 * 3_600_000).toISOString(),
        },
      },
    },
  });
};

/** The hosts of the sessions already stored under these IDs, which a telemetry event can't name. */
export const readStoredSessionHosts = async (
  esClient: ElasticsearchClient,
  namespace: string,
  sessionIds: readonly string[]
): Promise<Array<{ agentName: string; hostId: string }>> => {
  if (sessionIds.length === 0) return [];
  const response = await esClient.search({
    index: getAiAgentSessionIndex(namespace),
    ignore_unavailable: true,
    size: sessionIds.length,
    query: { terms: { [SESSION_ID_FIELD]: [...sessionIds] } },
    _source: ['gen_ai.agent.name', 'host.id'],
  });
  return response.hits.hits.flatMap(({ _source }) => {
    const source = _source as { gen_ai?: { agent?: { name?: string } }; host?: { id?: string } };
    return source.gen_ai?.agent?.name && source.host?.id
      ? [{ agentName: source.gen_ai.agent.name, hostId: source.host.id }]
      : [];
  });
};
