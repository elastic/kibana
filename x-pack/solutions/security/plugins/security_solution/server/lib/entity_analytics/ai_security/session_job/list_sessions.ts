/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { getSessionsWindow } from '../../../../../common/entity_analytics/ai_security/activity/build_agent_sessions';
import {
  getAiAgentSessionIndex,
  type AiAgentSessionSummary,
  type SessionsMode,
} from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import {
  selectSessions,
  type SessionsFilter,
} from '../../../../../common/entity_analytics/ai_security/sessions/sessions_filter';
import { runAiAgentSessionJob } from './run_session_job';

/** At most this many stored summaries are read for one list. */
const STORED_READ_CAP = 10_000;

export interface ListSessionsResult {
  readonly mode: SessionsMode;
  /** `stored` only: the space has no summaries index, so the job hasn't written anything. */
  readonly missing: boolean;
  readonly summaries: readonly AiAgentSessionSummary[];
  readonly stats: {
    /** Milliseconds from the request to the answer. */
    readonly took: number;
    /** `direct`: rows the readers' queries returned. `stored`: summaries the search returned. */
    readonly recordsRead: number;
    /** `direct` only: ES|QL queries the readers ran. */
    readonly queries?: number;
    /** Sessions in the window before the filter. */
    readonly sessionsInWindow: number;
    /** Sessions returned. */
    readonly sessions: number;
  };
}

/** Counts the rows the readers' ES|QL queries return, so a read can say how much it read. */
const withRowCount = (esClient: ElasticsearchClient) => {
  const tally = { rows: 0, queries: 0 };
  const esql = new Proxy(esClient.esql, {
    get: (target, property) => {
      if (property !== 'query') return Reflect.get(target, property);
      return async (...args: Parameters<typeof target.query>) => {
        const response = (await target.query(...args)) as unknown as { values?: unknown[][] };
        tally.rows += response.values?.length ?? 0;
        tally.queries += 1;
        return response;
      };
    },
  });
  const client = new Proxy(esClient, {
    get: (target, property) => (property === 'esql' ? esql : Reflect.get(target, property)),
  }) as ElasticsearchClient;
  return { client, tally };
};

const readStored = async (
  esClient: ElasticsearchClient,
  namespace: string,
  from: string
): Promise<{ missing: boolean; summaries: AiAgentSessionSummary[] }> => {
  const index = getAiAgentSessionIndex(namespace);
  if (!(await esClient.indices.exists({ index }))) return { missing: true, summaries: [] };
  const response = await esClient.search<AiAgentSessionSummary>({
    index,
    size: STORED_READ_CAP,
    query: { range: { 'event.start': { gte: from } } },
    sort: [{ 'event.start': 'desc' }],
  });
  return {
    missing: false,
    summaries: response.hits.hits.flatMap(({ _source }) => (_source ? [_source] : [])),
  };
};

/**
 * The sessions of a space for a window and a filter. `direct` runs the readers and the session
 * computation now, which is the job's own read path, and returns the result without storing any of
 * it. `stored` returns the summaries the job wrote.
 */
export const listSessions = async ({
  esClient,
  namespace,
  logger,
  signal,
  mode,
  from,
  to,
  filter,
}: {
  esClient: ElasticsearchClient;
  namespace: string;
  logger: Logger;
  signal: AbortSignal;
  mode: SessionsMode;
  from?: string;
  to?: string;
  filter?: SessionsFilter;
}): Promise<ListSessionsResult> => {
  const started = Date.now();
  const window = getSessionsWindow(started);
  const readFrom = from && from > window.from ? from : window.from;
  if (mode === 'stored') {
    const { missing, summaries } = await readStored(esClient, namespace, readFrom);
    const selected = selectSessions(summaries, { from: readFrom, to, filter });
    return {
      mode,
      missing,
      summaries: selected,
      stats: {
        took: Date.now() - started,
        recordsRead: summaries.length,
        sessionsInWindow: summaries.length,
        sessions: selected.length,
      },
    };
  }
  const { client, tally } = withRowCount(esClient);
  const result = await runAiAgentSessionJob({
    esClient: client,
    namespace,
    logger,
    signal,
    dryRun: true,
  });
  const all = result?.summaries ?? [];
  const selected = selectSessions(all, { from: readFrom, to, filter });
  return {
    mode,
    missing: false,
    summaries: selected,
    stats: {
      took: Date.now() - started,
      recordsRead: tally.rows,
      queries: tally.queries,
      sessionsInWindow: all.length,
      sessions: selected.length,
    },
  };
};
