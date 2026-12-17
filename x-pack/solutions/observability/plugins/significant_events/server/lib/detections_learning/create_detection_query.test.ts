/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import { HIGH_SEVERITY_THRESHOLD } from '@kbn/significant-events-schema';
import type { KnowledgeIndicatorClient } from '../knowledge_indicators';
import { createDetectionQuery, DetectionQueryRejectedError } from './create_detection_query';

const viewName = 'logs';
const validQuery = `FROM ${viewName} | WHERE error.type : "OutOfMemoryError"`;
const source = { id: 'source-1', view_name: viewName } as NightshiftSource;

const createClients = () => {
  const query = jest.fn().mockResolvedValue({});
  const upsertQuery = jest.fn().mockResolvedValue(undefined);
  return {
    query,
    upsertQuery,
    esClient: { esql: { query } } as unknown as ElasticsearchClient,
    kiClient: { upsertQuery } as unknown as KnowledgeIndicatorClient,
  };
};

describe('createDetectionQuery', () => {
  it('does not save an invalid ES|QL query', async () => {
    const { esClient, kiClient, upsertQuery } = createClients();

    await expect(
      createDetectionQuery({
        kiClient,
        source,
        esClient,
        queryInput: {
          title: 'Broken',
          description: '',
          esql: 'FROM logs | WHERE',
          severity_score: HIGH_SEVERITY_THRESHOLD,
        },
      })
    ).rejects.toBeInstanceOf(DetectionQueryRejectedError);
    expect(upsertQuery).not.toHaveBeenCalled();
  });

  it('rejects a severity below the high threshold before saving', async () => {
    const { esClient, kiClient, upsertQuery, query } = createClients();

    await expect(
      createDetectionQuery({
        kiClient,
        source,
        esClient,
        queryInput: {
          title: 'Weak',
          description: '',
          esql: validQuery,
          severity_score: HIGH_SEVERITY_THRESHOLD - 1,
        },
      })
    ).rejects.toThrow(/severity_score/);
    expect(query).not.toHaveBeenCalled();
    expect(upsertQuery).not.toHaveBeenCalled();
  });

  it('saves an eligible high-severity MATCH query', async () => {
    const { esClient, kiClient, upsertQuery, query } = createClients();

    const saved = await createDetectionQuery({
      kiClient,
      source,
      esClient,
      queryInput: {
        title: 'Checkout out of memory',
        description: 'Matches the investigation failure.',
        esql: validQuery,
        severity_score: HIGH_SEVERITY_THRESHOLD,
      },
    });

    expect(query).toHaveBeenCalledWith(
      { query: `${validQuery}\n| LIMIT 0`, format: 'json' },
      expect.any(Object)
    );
    expect(upsertQuery).toHaveBeenCalledWith(
      source.id,
      expect.objectContaining({
        title: 'Checkout out of memory',
        type: 'match',
        esql: { query: validQuery },
        severity_score: HIGH_SEVERITY_THRESHOLD,
      })
    );
    expect(saved.rule_backed).toBe(true);
  });
});
