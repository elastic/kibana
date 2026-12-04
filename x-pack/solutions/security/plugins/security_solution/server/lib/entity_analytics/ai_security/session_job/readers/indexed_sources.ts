/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { get } from 'lodash';
import type { SourceDocument } from '../../../../../../common/entity_analytics/ai_security/sessions/readers/indexed_sources';
import {
  normaliseAgentBuilderTrace,
  normaliseClaudeDesktopConnection,
  normaliseCodexSession,
  normaliseGoogleAdkRun,
} from '../../../../../../common/entity_analytics/ai_security/sessions/readers/indexed_sources';
import type { ReadContext, SourceReader } from './types';

const MAX = 10_000;

/** The index a source's importer writes in a space. The PoC stands these in for each source's own stream. */
export const getSourceIndex = (source: string, namespace: string): string =>
  `poc-v3-sources-${source}-${namespace}`;

const readerFor = (
  source: 'google_adk' | 'claude_desktop' | 'codex' | 'agent_builder',
  groupField: string,
  normalise: (docs: readonly SourceDocument[]) => ReturnType<typeof normaliseCodexSession>
): SourceReader<SourceDocument[]> => {
  const discoverChanged = async ({ esClient, namespace, signal }: ReadContext, since: string) => {
    const response = await esClient.search(
      {
        index: getSourceIndex(source, namespace),
        ignore_unavailable: true,
        size: 0,
        query: { range: { '@timestamp': { gte: since } } },
        aggs: { groups: { terms: { field: groupField, size: MAX } } },
      },
      { signal }
    );
    const buckets =
      (response.aggregations?.groups as { buckets?: Array<{ key: string }> } | undefined)
        ?.buckets ?? [];
    return buckets.map(({ key }) => key);
  };
  const readGroups = async (
    { esClient, namespace, signal }: ReadContext,
    ids: readonly string[]
  ) => {
    const bySession = new Map<string, SourceDocument[]>();
    if (ids.length === 0) return bySession;
    const response = await esClient.search(
      {
        index: getSourceIndex(source, namespace),
        ignore_unavailable: true,
        size: MAX,
        query: { terms: { [groupField]: [...ids] } },
        sort: [{ '@timestamp': 'asc' }],
      },
      { signal }
    );
    response.hits.hits.forEach((hit) => {
      const document = {
        id: hit._id,
        index: hit._index,
        source: (hit._source ?? {}) as Record<string, unknown>,
      };
      const key = get(document.source, groupField) as string | undefined;
      if (!key) return;
      bySession.set(key, [...(bySession.get(key) ?? []), document]);
    });
    return bySession;
  };
  return {
    source,
    discoverChanged,
    readGroups,
    normalise: normalise as SourceReader<SourceDocument[]>['normalise'],
  };
};

/** Google ADK: each run writes one session record and one record per tool call. The group is the session ID. */
export const googleAdkReader = readerFor('google_adk', 'session.id', normaliseGoogleAdkRun);
/** Claude Desktop's MCP bridge: one connection per session ID. */
export const claudeDesktopReader = readerFor(
  'claude_desktop',
  'session.id',
  normaliseClaudeDesktopConnection
);
/** Codex: one local session per rollout thread. */
export const codexReader = readerFor('codex', 'session.id', normaliseCodexSession);
/** Agent Builder's traces: the spans of one invocation share a trace ID. */
const agentBuilderTraces = readerFor('agent_builder', 'trace_id', normaliseAgentBuilderTrace);

export const agentBuilderReader: typeof agentBuilderTraces = {
  ...agentBuilderTraces,
  resolveReadKeys: async ({ esClient, namespace, signal }, nativeId) => {
    const response = await esClient.search(
      {
        index: getSourceIndex('agent_builder', namespace),
        ignore_unavailable: true,
        size: 0,
        query: { term: { 'attributes.gen_ai.conversation.id': nativeId } },
        aggs: { traces: { terms: { field: 'trace_id', size: MAX } } },
      },
      { signal }
    );
    const traces = response.aggregations?.traces as
      | { buckets?: Array<{ key: string }> }
      | undefined;
    return [...new Set([nativeId, ...(traces?.buckets ?? []).map(({ key }) => key)])];
  },
};
