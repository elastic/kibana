/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import { MINUTE_MS } from '../../../../common/time';
import {
  compileCountEvidenceQuery,
  compileEvidenceQuery,
} from '../../strategies/known_failures/compile_known_failure_query';
import { parseEvidenceQuery } from '../../strategies/known_failures/parse_evidence_query';
import { sampleLogs } from '../sample/sample_logs';
import { summarizeLogs } from '../summarize/summarize_logs';
import type { ResolvedScope } from '../types';

const logger = loggingSystemMock.createLogger();

/** A plain index: a `logs-*-*` name would match the built-in data stream template. */
const INDEX = 'grounding-test-logs';
const WINDOW_START = Date.UTC(2026, 11, 1, 10, 0);
const WINDOW_MINUTES = 20;
const TIMEOUTS = 8;
const REFUSALS = 4;
/** The minute with the burst, well before the newest five buckets. */
const BURST_MINUTE = 2;
const BURST = 10;
/** The minute the refusals start: the window a change-point signal would name. */
const REFUSALS_MINUTE = 10;

const kiScope = (esql: string, { series = false } = {}): ResolvedScope => {
  const range = {
    esql,
    from: WINDOW_START,
    to: WINDOW_START + WINDOW_MINUTES * MINUTE_MS,
    cpsEnabled: false,
  };
  const lines = parseEvidenceQuery(
    series ? compileCountEvidenceQuery({ ...range, bucketMinutes: 1 }) : compileEvidenceQuery(range)
  );
  if ('reason' in lines) throw new Error(lines.reason);
  const { kind, ...rest } = lines;
  return {
    ...rest,
    kind,
    origin: { type: 'evidence', detection_id: 'detection-1', evidence_id: 'E1' },
    ...(series
      ? {
          seriesQuery: compileCountEvidenceQuery({ ...range, bucketMinutes: 1 }),
        }
      : {}),
  };
};

// Proves against a real Elasticsearch that the grounding queries run as composed: patterns with an
// example inside one grouping, the indicator's projection holding for every read, the time-ordered
// sample, and field names that are not plain identifiers.
describe('grounding against Elasticsearch', () => {
  jest.setTimeout(10 * 60 * 1000);

  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;

  const timestamp = (offsetMs: number) => new Date(WINDOW_START + offsetMs).toISOString();

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: jest.setTimeout,
      // CATEGORIZE needs a platinum license; the trial includes it.
      settings: { es: { license: 'trial' } },
    });
    esServer = await startES();
    esClient = esServer.es.getClient();
    await esClient.indices.create({
      index: INDEX,
      mappings: {
        properties: {
          '@timestamp': { type: 'date' },
          'log.level': { type: 'keyword' },
          'host.name': { type: 'keyword' },
          'service.name': { type: 'keyword' },
          'trace.id': { type: 'keyword' },
          'cloud-region': { type: 'keyword' },
          secret: { type: 'keyword' },
          message: { type: 'text' },
        },
      },
    });
    const timeouts = Array.from({ length: TIMEOUTS }, (_, n) => ({
      '@timestamp': timestamp(n * 5_000),
      message: `timeout calling cart ${n}`,
      'cloud-region': 'eu',
    }));
    const refusals = Array.from({ length: REFUSALS }, (_, n) => ({
      '@timestamp': timestamp((REFUSALS_MINUTE + n) * MINUTE_MS),
      message: `connection refused by db-${n}`,
      'service.name': `client:${n}`,
      'trace.id': `request-${n}`,
    }));
    // The newest line has no `cloud-region`, which an older line does have.
    const burst = Array.from({ length: BURST }, (_, n) => ({
      '@timestamp': timestamp(BURST_MINUTE * MINUTE_MS + n * 1_000),
      message: `timeout calling cart ${n}`,
    }));
    await esClient.bulk({
      refresh: true,
      operations: [...timeouts, ...refusals, ...burst].flatMap((doc, n) => [
        { index: { _index: INDEX, _id: `doc-${n}` } },
        { ...doc, 'log.level': 'error', 'host.name': `node-${n % 3}`, secret: `token-${n}` },
      ]),
    });
  });

  afterAll(async () => {
    // Teardown only: a failure to stop must not hide the test result.
    await esServer?.stop().catch(() => {});
  });

  const TOTAL = TIMEOUTS + REFUSALS + BURST;

  it('summarizes the lines: total, span, one pattern per kind of message with an example, and the column names', async () => {
    const scope = kiScope(
      `FROM ${INDEX} | WHERE log.level == "error" | KEEP @timestamp, message, host.name`
    );

    const summary = await summarizeLogs({ scope, esClient, logger });

    expect(summary).toMatchObject({
      status: 'found',
      total: TOTAL,
      field: 'message',
      patterns_state: 'ok',
      columns: [
        { prefix: '', names: ['@timestamp', 'message'] },
        { prefix: 'host', names: ['name'] },
      ],
    });
    if (summary.status !== 'found') return;
    expect(summary.patterns.map(({ count }) => count)).toEqual([TIMEOUTS + BURST, REFUSALS]);
    expect(summary.patterns.every(({ example }) => typeof example === 'string')).toBe(true);
    expect(summary.patterns[0].ref).toBe('E1-pattern#1');
    expect(summary.patterns[1].context).toBeUndefined();
  });

  it('digests a whole series, whose peak is outside the newest buckets', async () => {
    const scope = kiScope(`FROM ${INDEX} | WHERE log.level == "error"`, { series: true });

    const summary = await summarizeLogs({ scope, esClient, logger });

    if (summary.status !== 'found') throw new Error(`expected found, got ${summary.status}`);
    const [timeout, refusal] = summary.patterns;
    expect(timeout.context).toBeUndefined();
    const id = refusal.example?.split('db-')[1];
    expect(refusal.context).toEqual({
      'service.name': `client:${id}`,
      'trace.id': `request-${id}`,
    });
    expect(summary.series?.digest).toMatchObject({
      total: TOTAL,
      peak: { period: timestamp(BURST_MINUTE * MINUTE_MS), matches: BURST },
    });
    const periods = summary.series?.buckets.map(({ period }) => period) ?? [];
    // Minutes 0 and 2, and the four minutes of the refusals.
    expect(periods.length).toBeGreaterThanOrEqual(2 + REFUSALS);
    expect(periods).toEqual([...periods].sort().reverse());
  });

  it('reads the lines of a window and the level before it from the series planned with them', async () => {
    const esql = `FROM ${INDEX} | WHERE log.level == "error"`;
    const splitAt = WINDOW_START + REFUSALS_MINUTE * MINUTE_MS;
    const windowEnd = WINDOW_START + WINDOW_MINUTES * MINUTE_MS;
    const lines = parseEvidenceQuery(
      compileEvidenceQuery({ esql, from: splitAt, to: windowEnd, cpsEnabled: false })
    );
    if ('reason' in lines) throw new Error(lines.reason);
    const scope: ResolvedScope = {
      ...lines,
      origin: { type: 'evidence', detection_id: 'detection-1', evidence_id: 'E1' },
      seriesQuery: compileCountEvidenceQuery({
        esql,
        from: WINDOW_START,
        to: windowEnd,
        bucketMinutes: 1,
        cpsEnabled: false,
      }),
      seriesSplitAt: new Date(splitAt).toISOString(),
    };

    const summary = await summarizeLogs({ scope, esClient, logger });

    expect(summary).toMatchObject({
      status: 'found',
      total: REFUSALS,
      series: {
        digest: {
          total: TOTAL,
          // Minutes 0 to 9, empty ones included: the timeouts, the burst, and quiet minutes.
          before: { buckets: REFUSALS_MINUTE, lowest: 0, highest: BURST, median: 0 },
          // Minutes 10 to 19: the refusals, then quiet.
          after: { buckets: WINDOW_MINUTES - REFUSALS_MINUTE, lowest: 0, highest: 1, median: 0 },
        },
      },
    });
  });

  it('keeps the level before a window with no line, as a drop to zero leaves it', async () => {
    const esql = `FROM ${INDEX} | WHERE log.level == "error"`;
    const windowEnd = WINDOW_START + WINDOW_MINUTES * MINUTE_MS;
    // The last four minutes hold no line; the series spans the whole window.
    const splitAt = windowEnd - 4 * MINUTE_MS;
    const lines = parseEvidenceQuery(
      compileEvidenceQuery({ esql, from: splitAt, to: windowEnd, cpsEnabled: false })
    );
    if ('reason' in lines) throw new Error(lines.reason);
    const scope: ResolvedScope = {
      ...lines,
      origin: { type: 'evidence', detection_id: 'detection-1', evidence_id: 'E1' },
      seriesQuery: compileCountEvidenceQuery({
        esql,
        from: WINDOW_START,
        to: windowEnd,
        bucketMinutes: 1,
        cpsEnabled: false,
      }),
      seriesSplitAt: new Date(splitAt).toISOString(),
    };

    expect(await summarizeLogs({ scope, esClient, logger })).toMatchObject({
      status: 'empty',
      series: {
        digest: {
          before: { buckets: WINDOW_MINUTES - 4, lowest: 0, highest: BURST },
          after: { buckets: 4, lowest: 0, highest: 0, median: 0 },
        },
      },
    });
  });

  it('counts a scope with no text column, and says so', async () => {
    const scope = kiScope(
      `FROM ${INDEX} | WHERE log.level == "error" | KEEP @timestamp, host.name`
    );

    expect(await summarizeLogs({ scope, esClient, logger })).toMatchObject({
      status: 'found',
      total: TOTAL,
      patterns_state: 'no_text_field',
      patterns: [],
    });
  });

  it('keeps a field the indicator dropped out of both tools, whatever the agent asks', async () => {
    const scope = kiScope(`FROM ${INDEX} | WHERE log.level == "error" | DROP secret`);

    const summary = await summarizeLogs({ scope, esClient, logger });
    const sample = await sampleLogs({
      scope,
      fields: ['secret'],
      order: 'newest',
      esClient,
      logger,
    });

    if (summary.status !== 'found') throw new Error(`expected found, got ${summary.status}`);
    expect(JSON.stringify(summary.columns)).not.toContain('secret');
    const preview = await sampleLogs({ scope, order: 'newest', esClient, logger });
    expect(preview).toMatchObject({ status: 'found' });
    expect(JSON.stringify(preview)).not.toContain('token-');
    expect(sample).toMatchObject({ status: 'unknown_field', field: 'secret' });
    expect(JSON.stringify(sample)).not.toContain('token-');
  });

  it('samples the newest rows, then the oldest, of the named columns only', async () => {
    const scope = kiScope(`FROM ${INDEX} | WHERE log.level == "error"`);

    const newest = await sampleLogs({
      scope,
      fields: ['message'],
      order: 'newest',
      esClient,
      logger,
    });
    const oldest = await sampleLogs({
      scope,
      fields: ['message'],
      order: 'oldest',
      esClient,
      logger,
    });

    if (newest.status !== 'found' || oldest.status !== 'found') {
      throw new Error('expected rows');
    }
    expect(newest.rows).toHaveLength(20);
    expect(newest.truncated).toBe(true);
    expect(newest.rows[0].row).toEqual({
      '@timestamp': timestamp((10 + REFUSALS - 1) * MINUTE_MS),
      message: `connection refused by db-${REFUSALS - 1}`,
    });
    expect(oldest.rows[0].row).toEqual({
      '@timestamp': timestamp(0),
      message: 'timeout calling cart 0',
    });
  });

  it('reads a field name that is not a plain identifier, valued only in older rows', async () => {
    const scope = kiScope(`FROM ${INDEX} | WHERE log.level == "error"`);

    const sample = await sampleLogs({
      scope,
      fields: ['cloud-region'],
      order: 'oldest',
      esClient,
      logger,
    });

    expect(sample).toMatchObject({
      status: 'found',
      rows: expect.arrayContaining([
        expect.objectContaining({ row: expect.objectContaining({ 'cloud-region': 'eu' }) }),
      ]),
    });
  });

  it('refuses a name that is not a column, and lists the columns that are', async () => {
    const scope = kiScope(`FROM ${INDEX} | WHERE log.level == "error"`);

    const sample = await sampleLogs({
      scope,
      fields: ['no.such.field'],
      order: 'newest',
      logger,
      esClient,
    });

    expect(sample).toMatchObject({
      status: 'unknown_field',
      field: 'no.such.field',
      columns: expect.arrayContaining(['message', 'host.name', 'cloud-region']),
    });
  });

  it('refuses a text field the agent names that is not a column', async () => {
    const scope = kiScope(`FROM ${INDEX} | WHERE log.level == "error"`);

    expect(await summarizeLogs({ scope, field: 'no.such.field', esClient, logger })).toMatchObject({
      status: 'unknown_field',
      field: 'no.such.field',
    });
  });

  it('answers empty for a scope with no line', async () => {
    const scope = kiScope(`FROM ${INDEX} | WHERE log.level == "never"`);

    expect(await summarizeLogs({ scope, esClient, logger })).toEqual({ status: 'empty' });
    expect(
      await sampleLogs({ scope, fields: ['message'], order: 'newest', esClient, logger })
    ).toEqual({
      status: 'empty',
    });
  });
});
