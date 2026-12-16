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
import { runEvidence } from '../run_evidence';
import { MINUTE_MS } from '../../../../common/time';

/** A plain index: a `logs-*-*` name would match the built-in data stream template. */
const INDEX = 'evidence-test-logs';
const WINDOW_START = Date.UTC(2026, 11, 1, 10, 0);
const DOCUMENT_COUNT = 7;
/** A knowledge indicator that keeps `service.name`, which is mapped but never set. */
const KI_QUERY = `FROM ${INDEX} | WHERE log.level == "error" | KEEP message, log.level, service.name`;

// Proves against a real Elasticsearch that Known failures' evidence queries run once parsed and
// reprinted, with one limit appended, and are read as rows.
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

  it('holds only the first 5 rows of a longer result and flags the rest as left out', async () => {
    const result = await runEvidence({
      esClient,
      query: `FROM ${INDEX} | SORT @timestamp ASC | KEEP message`,
    });

    expect(result).toMatchObject({
      result: 'found',
      rows_read: 6,
      rows_truncated: true,
    });
    expect(result.result === 'found' && result.rows).toHaveLength(5);
  });
});
