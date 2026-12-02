/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import {
  compileCountEvidenceQuery,
  compileEvidenceQuery,
} from '../../strategies/known_failures/compile_known_failure_query';
import { buildCase } from '../build_case';
import { createEvidenceReader } from '../evidence_reader';
import type { CaseSignal } from '../judge_case_types';
import { runEvidence } from '../run_evidence';

/** A plain index: a `logs-*-*` name would match the built-in data stream template. */
const INDEX = 'evidence-test-logs';
const SERIES_INDEX = 'evidence-test-series';
/** Matches per minute of the series index: a short burst, then a longer, lower run. */
const SERIES = [0, 0, 0, 0, 0, 0, 2, 9, 3, 3, 0, 1];
const MINUTE_MS = 60_000;
const WINDOW_START = Date.UTC(2026, 11, 1, 10, 0);
const DOCUMENT_COUNT = 7;
/** A knowledge indicator that keeps `service.name`, which is mapped but never set. */
const KI_QUERY = `FROM ${INDEX} | WHERE log.level == "error" | KEEP message, log.level, service.name`;

// Proves against a real Elasticsearch that Known failures' evidence queries run as stored, with
// one limit appended, and are read as rows or as a series.
describe('runEvidence against Elasticsearch', () => {
  jest.setTimeout(10 * 60 * 1000);

  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;

  const range = {
    esql: KI_QUERY,
    from: WINDOW_START,
    to: WINDOW_START + MINUTE_MS,
    cpsEnabled: false,
  };

  beforeAll(async () => {
    const { startES } = createTestServers({ adjustTimeout: jest.setTimeout });
    esServer = await startES();
    esClient = esServer.es.getClient();
    await esClient.indices.create({
      index: INDEX,
      mappings: {
        properties: {
          '@timestamp': { type: 'date' },
          'log.level': { type: 'keyword' },
          'service.name': { type: 'keyword' },
          message: { type: 'text' },
        },
      },
    });
    await esClient.bulk({
      refresh: true,
      operations: Array.from({ length: DOCUMENT_COUNT }, (_, n) => [
        { index: { _index: INDEX, _id: `doc-${n}` } },
        {
          '@timestamp': new Date(WINDOW_START + n * 5_000).toISOString(),
          'log.level': 'error',
          message: `timeout calling cart ${n}`,
        },
      ]).flat(),
    });
  });

  const seedSeries = async () => {
    await esClient.indices.create({
      index: SERIES_INDEX,
      mappings: {
        properties: { '@timestamp': { type: 'date' }, 'log.level': { type: 'keyword' } },
      },
    });
    await esClient.bulk({
      refresh: true,
      operations: SERIES.flatMap((count, minute) =>
        Array.from({ length: count }, (_, n) => [
          { index: { _index: SERIES_INDEX } },
          {
            '@timestamp': new Date(WINDOW_START + minute * MINUTE_MS + n * 1_000).toISOString(),
            'log.level': 'error',
          },
        ]).flat()
      ),
    });
  };

  afterAll(async () => {
    // Teardown only: a failure to stop must not hide the test result.
    await esServer?.stop().catch(() => {});
  });

  it('reads the unusual-minute query as documents, newest first, without all-null or id columns', async () => {
    const result = await runEvidence({ esClient, query: compileEvidenceQuery(range) });

    expect(result).toMatchObject({ result: 'found', rows_truncated: true });
    expect(result.result === 'found' && result.rows).toEqual(
      [6, 5, 4, 3, 2].map((n) => ({ message: `timeout calling cart ${n}`, 'log.level': 'error' }))
    );
  });

  it('reads the count query as computed rows', async () => {
    const result = await runEvidence({
      esClient,
      query: compileCountEvidenceQuery({ ...range, bucketMinutes: 1 }),
    });

    expect(result).toMatchObject({
      result: 'found',
      rows: [{ matches: DOCUMENT_COUNT }],
    });
  });

  it('digests a series longer than 5 rows, so the case holds its nonzero ranges with their peaks and newest row, not its first rows', async () => {
    await seedSeries();
    const query = compileCountEvidenceQuery({
      esql: `FROM ${SERIES_INDEX} | WHERE log.level == "error"`,
      from: WINDOW_START,
      to: WINDOW_START + SERIES.length * MINUTE_MS,
      bucketMinutes: 1,
      cpsEnabled: false,
    });
    const signal = {
      status: 'breached',
      data: {
        entity: { type: 'service', name: 'checkout' },
        bucket_end: WINDOW_START,
        details: {},
        title: 'series',
        evidence_esql: query,
      },
    } as unknown as CaseSignal;

    const {
      case: { evidence },
    } = await buildCase({
      kind: 'new_event',
      signal,
      reader: createEvidenceReader({ esClient }),
    });

    const minute = (n: number) => new Date(WINDOW_START + n * MINUTE_MS).toISOString();
    expect(evidence[0]).toMatchObject({
      result: 'found',
      rows_read: SERIES.length,
      from: minute(0),
      to: minute(11),
      nonzero_row_ranges: [
        { from: minute(6), to: minute(9), peak_value: 9, peak_at: minute(7) },
        { from: minute(11), to: minute(11), peak_value: 1, peak_at: minute(11) },
      ],
      last_row_value: 1,
    });
    for (const field of [
      'kind',
      'rows',
      'row_count',
      'columns',
      'rows_truncated',
      'cells_truncated',
      'series_skipped',
    ]) {
      expect(evidence[0]).not.toHaveProperty(field);
    }
  });
});
