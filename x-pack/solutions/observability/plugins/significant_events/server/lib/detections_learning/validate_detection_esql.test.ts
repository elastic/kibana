/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { EsqlQueryValidationError } from '../significant_events/validate_esql_query';
import { validateDetectionEsql } from './validate_detection_esql';

const viewName = 'logs';

const createClient = (query = jest.fn().mockResolvedValue({})) => ({
  query,
  esClient: { esql: { query } } as unknown as ElasticsearchClient,
});

describe('validateDetectionEsql', () => {
  it('rejects a query whose FROM is not the source view without executing it', async () => {
    const { esClient, query } = createClient();

    await expect(
      validateDetectionEsql({
        esqlQuery: 'FROM other | WHERE error.type : "OutOfMemoryError"',
        viewName,
        esClient,
      })
    ).rejects.toBeInstanceOf(EsqlQueryValidationError);
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects an over-broad full-text predicate without executing it', async () => {
    const { esClient, query } = createClient();

    await expect(
      validateDetectionEsql({
        esqlQuery: `FROM ${viewName} | WHERE message : "request failed"`,
        viewName,
        esClient,
      })
    ).rejects.toBeInstanceOf(EsqlQueryValidationError);
    expect(query).not.toHaveBeenCalled();
  });

  it('executes a specific query with LIMIT 0', async () => {
    const { esClient, query } = createClient();
    const esqlQuery = `FROM ${viewName} | WHERE error.type : "OutOfMemoryError"`;

    await validateDetectionEsql({ esqlQuery, viewName, esClient });

    expect(query).toHaveBeenCalledWith(
      { query: `${esqlQuery}\n| LIMIT 0`, format: 'json' },
      expect.any(Object)
    );
  });

  it('turns an execution failure into a validation error', async () => {
    const { esClient } = createClient(jest.fn().mockRejectedValue(new Error('unknown column')));

    await expect(
      validateDetectionEsql({
        esqlQuery: `FROM ${viewName} | WHERE error.type : "OutOfMemoryError"`,
        viewName,
        esClient,
      })
    ).rejects.toThrow('ES|QL query failed: unknown column');
  });
});
