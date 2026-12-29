/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { ModelProvider, ToolEventEmitter } from '@kbn/agent-builder-server';
import type { IScopedClusterClient } from '@kbn/core-elasticsearch-server';
import { generateVisualizationEsql } from './generate_visualization_esql';
import {
  CUSTOM_CONTENT_MULTI_QUERY_INSTRUCTIONS,
  CUSTOM_CONTENT_ESQL_INSTRUCTIONS,
  generateCustomContentEsql,
} from './custom_content_esql';

jest.mock('./generate_visualization_esql', () => ({
  generateVisualizationEsql: jest.fn(),
}));

const mockGenerate = generateVisualizationEsql as jest.Mock;

describe('generateCustomContentEsql', () => {
  const params = {
    nlQuery: 'a status card per host',
    index: 'logs-*',
    existingQueries: ['FROM logs-* | STATS count = COUNT(*) BY host'],
    modelProvider: {} as ModelProvider,
    events: {} as ToolEventEmitter,
    logger: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger,
    esClient: {} as IScopedClusterClient,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockGenerate.mockResolvedValue({ query: 'FROM logs-*' });
  });

  it('passes the request through with the custom content instructions', async () => {
    const result = await generateCustomContentEsql(params);

    expect(mockGenerate).toHaveBeenCalledWith({
      ...params,
      extraInstructions: CUSTOM_CONTENT_ESQL_INSTRUCTIONS,
    });
    expect(result).toBe('FROM logs-*');
  });

  it('tells the model to group by a field under its exact name, so a button can filter on it', () => {
    expect(CUSTOM_CONTENT_ESQL_INSTRUCTIONS).toContain(
      'Group by a field under its exact name, `.keyword` included'
    );
    expect(CUSTOM_CONTENT_ESQL_INSTRUCTIONS).toContain(
      'not even the name of its parent field (`BY host = host.keyword`)'
    );
    expect(CUSTOM_CONTENT_ESQL_INSTRUCTIONS).toContain(
      'This holds even when the request names the column'
    );
    expect(CUSTOM_CONTENT_ESQL_INSTRUCTIONS).toContain(
      'the human-readable aliases above do not apply to grouping columns'
    );
  });

  it('keeps grouping columns out of the multi-query naming rule', () => {
    expect(CUSTOM_CONTENT_MULTI_QUERY_INSTRUCTIONS).toContain(
      'Name every measure and computed column after what it holds'
    );
    expect(CUSTOM_CONTENT_MULTI_QUERY_INSTRUCTIONS).toContain(
      'A grouping column keeps its field name'
    );
  });

  it('adds the multi-query instructions when the query is one of several', async () => {
    await generateCustomContentEsql({ ...params, queryCount: 2 });

    expect(mockGenerate).toHaveBeenCalledWith({
      ...params,
      extraInstructions: `${CUSTOM_CONTENT_ESQL_INSTRUCTIONS}${CUSTOM_CONTENT_MULTI_QUERY_INSTRUCTIONS}`,
    });
  });

  it('does not pass queryCount on to the generator', async () => {
    await generateCustomContentEsql({ ...params, queryCount: 2 });

    expect(mockGenerate.mock.calls[0][0]).not.toHaveProperty('queryCount');
  });

  it('throws with the reason and the caller hint when no query is produced', async () => {
    mockGenerate.mockResolvedValue({ query: undefined, error: 'index not found' });

    await expect(generateCustomContentEsql(params)).rejects.toThrow(
      'Could not generate an ES|QL query for this panel: index not found. Pass an exact "index"'
    );
  });

  it('only suggests a query the user supplied, never one the agent writes', async () => {
    mockGenerate.mockResolvedValue({ query: undefined, error: 'index not found' });

    const message = await generateCustomContentEsql(params).then(
      () => '',
      (error: Error) => error.message
    );

    expect(message).toContain('an ES|QL query the user supplied');
    expect(message).not.toContain('yourself');
  });

  it('says no query was produced when the generator gives no reason', async () => {
    mockGenerate.mockResolvedValue({ query: undefined });

    await expect(generateCustomContentEsql(params)).rejects.toThrow(
      'no query was produced. Pass an exact "index"'
    );
  });

  describe('instructions', () => {
    it('replaces the LIMIT 10 chart default with LIMIT 100', () => {
      expect(CUSTOM_CONTENT_ESQL_INSTRUCTIONS).toContain('LIMIT 100');
      expect(CUSTOM_CONTENT_ESQL_INSTRUCTIONS).toContain('Do NOT default to LIMIT 10');
    });

    it('keeps ordinal content in the order the user listed', () => {
      expect(CUSTOM_CONTENT_ESQL_INSTRUCTIONS).toContain('funnel');
      expect(CUSTOM_CONTENT_ESQL_INSTRUCTIONS).toContain('never sort a funnel by its values');
    });

    it('lets a data query of headline numbers be one row, and keeps it to its own data', () => {
      expect(CUSTOM_CONTENT_MULTI_QUERY_INSTRUCTIONS).toContain(
        'ONE row with one column per number'
      );
      expect(CUSTOM_CONTENT_MULTI_QUERY_INSTRUCTIONS).toContain(
        'ONLY the data it was described for'
      );
      expect(CUSTOM_CONTENT_MULTI_QUERY_INSTRUCTIONS).toContain('snake_case');
    });

    it('asks for one row per item', () => {
      expect(CUSTOM_CONTENT_ESQL_INSTRUCTIONS).toContain('one row per item');
    });

    it('shows how to build one row per step when each step has its own filter', () => {
      expect(CUSTOM_CONTENT_ESQL_INSTRUCTIONS).toContain(
        'never compute them as columns of one STATS row'
      );
      expect(CUSTOM_CONTENT_ESQL_INSTRUCTIONS).toContain('| FORK (STATS flights = COUNT(*)');
      expect(CUSTOM_CONTENT_ESQL_INSTRUCTIONS).toContain('SORT step_no');
    });
  });
});
