/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import {
  AGENT_SESSIONS_DIR,
  AGENT_SESSIONS_INDEX_PATH,
  formatAgentSessionFile,
} from '../../common/agent_sessions';
import type { AgentSessionSpan } from '../../common/agent_sessions';
import type { AuditedSandboxSession } from '../sandbox_audit';

/** Overrides the index the sessions are read from. The evals point it at a frozen corpus. */
const getTracesIndex = (): string =>
  process.env.NIGHTSHIFT_AGENT_SESSIONS_INDEX || 'traces-agent_builder.otel-*';

const ONE_MONTH_MS = 30 * 24 * 60 * 60 * 1000;
/** Newest sessions kept. `NIGHTSHIFT_AGENT_SESSIONS_MAX` raises it, as the assistant recall eval does. */
const getMaxSessions = (): number => {
  const max = Number(process.env.NIGHTSHIFT_AGENT_SESSIONS_MAX);
  return Number.isInteger(max) && max > 0 ? max : 500;
};
const TRACES_PER_QUERY = 10;
/** Batches loaded and written at the same time. */
const PARALLEL_BATCHES = 4;
const SPANS_PER_PAGE = 5_000;
/**
 * New bytes written per round, newest sessions first; a later round picks up the rest.
 * `NIGHTSHIFT_AGENT_SESSIONS_WRITE_BUDGET_MB` raises it, which the assistant recall eval does so
 * that its first round writes the whole frozen corpus.
 */
const getWriteBudgetBytes = (): number => {
  const megabytes = Number(process.env.NIGHTSHIFT_AGENT_SESSIONS_WRITE_BUDGET_MB);
  return (Number.isFinite(megabytes) && megabytes > 0 ? megabytes : 16) * 1024 * 1024;
};
const INDEX_MAX_BYTES = 4 * 1024 * 1024;

/**
 * The time range of sessions to write. Production keeps the last month. The evals set
 * `NIGHTSHIFT_AGENT_SESSIONS_NOW` to the end of a frozen corpus and keep everything up to it.
 */
export const getAgentSessionsWindow = (now: Date = new Date()): { since?: Date; until: Date } => {
  const frozen = process.env.NIGHTSHIFT_AGENT_SESSIONS_NOW;
  if (frozen) {
    const until = new Date(frozen);
    if (Number.isNaN(until.getTime())) {
      throw new Error(`NIGHTSHIFT_AGENT_SESSIONS_NOW is not a date: ${frozen}`);
    }
    return { until };
  }
  return { since: new Date(now.getTime() - ONE_MONTH_MS), until: now };
};

/** Spans written per session id, so an unchanged session is not written again. */
type SessionCatalog = Record<string, number>;

const readCatalog = async (session: AuditedSandboxSession): Promise<SessionCatalog> => {
  const [metadata] = await session.statFiles([AGENT_SESSIONS_INDEX_PATH]);
  if (!metadata?.exists || metadata.is_dir) return {};
  const [result] = await session.readFiles([
    { path: AGENT_SESSIONS_INDEX_PATH, maxReadBytes: INDEX_MAX_BYTES },
  ]);
  if (!result?.success) return {};
  try {
    const parsed: unknown = JSON.parse(result.content.toString('utf8'));
    return typeof parsed === 'object' && parsed !== null ? (parsed as SessionCatalog) : {};
  } catch {
    return {};
  }
};

interface SessionBucket {
  key: string;
  doc_count: number;
}

const listSessions = async ({
  esClient,
  since,
  until,
  signal,
}: {
  esClient: ElasticsearchClient;
  since?: Date;
  until: Date;
  signal?: AbortSignal;
}): Promise<SessionBucket[]> => {
  const response = await esClient.search(
    {
      index: getTracesIndex(),
      size: 0,
      query: {
        range: {
          '@timestamp': {
            ...(since ? { gte: since.toISOString() } : {}),
            lte: until.toISOString(),
          },
        },
      },
      aggs: {
        sessions: {
          terms: { field: 'trace_id', size: getMaxSessions(), order: { latest: 'desc' } },
          aggs: { latest: { max: { field: '@timestamp' } } },
        },
      },
    },
    { signal }
  );
  const aggregation = response.aggregations?.sessions as { buckets?: SessionBucket[] } | undefined;
  return aggregation?.buckets ?? [];
};

const loadSpans = async ({
  esClient,
  traceIds,
  signal,
}: {
  esClient: ElasticsearchClient;
  traceIds: string[];
  signal?: AbortSignal;
}): Promise<Map<string, AgentSessionSpan[]>> => {
  const byTrace = new Map<string, AgentSessionSpan[]>();
  let searchAfter: Array<string | number> | undefined;
  for (;;) {
    const response = await esClient.search<AgentSessionSpan & { trace_id: string }>(
      {
        index: getTracesIndex(),
        size: SPANS_PER_PAGE,
        track_total_hits: false,
        _source: [
          'trace_id',
          '@timestamp',
          'attributes.gen_ai.input.messages',
          'attributes.gen_ai.output.messages',
        ],
        query: { terms: { trace_id: traceIds } },
        sort: [{ '@timestamp': 'asc' }, { span_id: 'asc' }],
        ...(searchAfter ? { search_after: searchAfter } : {}),
      },
      { signal }
    );
    const { hits } = response.hits;
    for (const hit of hits) {
      const source = hit._source;
      if (!source) continue;
      byTrace.set(source.trace_id, [...(byTrace.get(source.trace_id) ?? []), source]);
    }
    const last = hits[hits.length - 1];
    if (hits.length < SPANS_PER_PAGE || !last?.sort) return byTrace;
    searchAfter = last.sort as Array<string | number>;
  }
};

export interface MaterializeAgentSessionsResult {
  /** Sessions found in the time range. */
  sessionCount: number;
  /** Session files written this round. */
  writtenCount: number;
  /** Sessions in range that were not written because this round's write budget ran out. */
  pendingCount: number;
  podReset: boolean;
}

/**
 * Writes the recorded agent sessions into `/workspace/agent_sessions/<trace id>.txt`, one file per
 * session, newest first. A session already on the pod with the same span count is left alone, and
 * a reset pod is rewritten from scratch. Each round writes at most a fixed number of bytes, so a
 * cold pod fills up over a few rounds instead of stalling the first one.
 */
export const materializeAgentSessions = async ({
  session,
  esClient,
  logger,
  signal,
  window = getAgentSessionsWindow(),
  writeBudgetBytes = getWriteBudgetBytes(),
}: {
  session: AuditedSandboxSession;
  esClient: ElasticsearchClient;
  logger: Logger;
  signal?: AbortSignal;
  window?: { since?: Date; until: Date };
  writeBudgetBytes?: number;
}): Promise<MaterializeAgentSessionsResult> => {
  const podReset = session.isReset;
  const [sessions, prior] = await Promise.all([
    listSessions({ esClient, ...window, signal }),
    podReset ? Promise.resolve<SessionCatalog>({}) : readCatalog(session),
  ]);

  const catalog: SessionCatalog = { ...prior };
  const stale = sessions.filter(({ key, doc_count: spans }) => prior[key] !== spans);
  let writtenBytes = 0;
  let writtenCount = 0;
  if (stale.length > 0) {
    await session.mkdirs([AGENT_SESSIONS_DIR]);
  }

  const batches = Array.from({ length: Math.ceil(stale.length / TRACES_PER_QUERY) }, (_, index) =>
    stale.slice(index * TRACES_PER_QUERY, (index + 1) * TRACES_PER_QUERY)
  );
  const writeBatch = async (batch: SessionBucket[]) => {
    const spansByTrace = await loadSpans({
      esClient,
      traceIds: batch.map(({ key }) => key),
      signal,
    });
    const files = batch.flatMap(({ key }) => {
      const spans = spansByTrace.get(key);
      return spans
        ? [
            {
              traceId: key,
              spanCount: spans.length,
              content: Buffer.from(formatAgentSessionFile({ traceId: key, spans }), 'utf8'),
            },
          ]
        : [];
    });
    const results = await session.writeFiles(
      files.map(({ traceId, content }) => ({
        path: `${AGENT_SESSIONS_DIR}/${traceId}.txt`,
        content,
      }))
    );
    results.forEach((result, index) => {
      if (!result.success) return;
      catalog[files[index].traceId] = files[index].spanCount;
      writtenBytes += files[index].content.length;
      writtenCount++;
    });
  };

  // Waves of a few batches at a time. The budget and the abort signal are checked between waves,
  // and the catalog is written after each, so a round cut short by the step timeout keeps what it wrote.
  for (
    let wave = 0;
    wave < batches.length && writtenBytes < writeBudgetBytes && !signal?.aborted;
    wave += PARALLEL_BATCHES
  ) {
    await Promise.all(batches.slice(wave, wave + PARALLEL_BATCHES).map(writeBatch));
    await session.writeFiles([
      { path: AGENT_SESSIONS_INDEX_PATH, content: Buffer.from(JSON.stringify(catalog), 'utf8') },
    ]);
  }
  const pendingCount = stale.length - writtenCount;
  logger.info(
    `Materialized ${writtenCount} agent session file(s) (${sessions.length} in range, ${pendingCount} pending)`
  );
  return { sessionCount: sessions.length, writtenCount, pendingCount, podReset };
};
