/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { injectMetadataColumns } from '@kbn/securitysolution-utils';
import { ruleExecutionLogMock } from '../../../rule_monitoring/mocks';
import { validateEsqlQuery } from './validate_esql_query';
import { getTransformedQuery } from './get_transformed_query';

jest.mock('./validate_esql_query', () => ({
  validateEsqlQuery: jest.fn().mockResolvedValue(true),
}));
jest.mock('@kbn/securitysolution-utils', () => ({
  ...jest.requireActual('@kbn/securitysolution-utils'),
  injectMetadataColumns: jest.fn(),
}));

const ORIGINAL_QUERY = 'FROM logs* | KEEP host.name';
const TRANSFORMED_QUERY =
  'FROM logs* METADATA _id, _index, _version, _source | KEEP host.name, _id, _index, _version, _source';
const TRANSFORMED_QUERY_WITH_FIELDS = `${TRANSFORMED_QUERY}, host.upper`;
const METADATA_COLUMNS = ['_id', '_index', '_version', '_source'];

describe('getTransformedQuery', () => {
  const ruleExecutionLogger = ruleExecutionLogMock.forExecutors.create();
  const injectMetadataColumnsMock = injectMetadataColumns as jest.Mock;
  const validateEsqlQueryMock = validateEsqlQuery as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    injectMetadataColumnsMock.mockImplementation(
      (_query: string, { extraKeepColumns }: { extraKeepColumns: string[] }) =>
        extraKeepColumns.length > 0 ? TRANSFORMED_QUERY_WITH_FIELDS : TRANSFORMED_QUERY
    );
    validateEsqlQueryMock.mockResolvedValue(true);
  });

  describe('aggregating queries', () => {
    it('returns original query unchanged', async () => {
      const result = await getTransformedQuery({
        originalQuery: ORIGINAL_QUERY,
        ruleExecutionLogger,
        isAggregating: true,
        extraKeepColumns: ['host.upper'],
      });

      expect(result).toEqual({ query: ORIGINAL_QUERY, extraKeepColumns: [] });
      expect(injectMetadataColumnsMock).not.toHaveBeenCalled();
      expect(validateEsqlQueryMock).not.toHaveBeenCalled();
    });
  });

  it('injects the source metadata columns, widens KEEP with the extra columns and validates', async () => {
    const result = await getTransformedQuery({
      originalQuery: ORIGINAL_QUERY,
      ruleExecutionLogger,
      isAggregating: false,
      extraKeepColumns: ['host.upper'],
    });

    expect(result).toEqual({
      query: TRANSFORMED_QUERY_WITH_FIELDS,
      extraKeepColumns: ['host.upper'],
    });
    expect(injectMetadataColumnsMock).toHaveBeenCalledTimes(1);
    expect(injectMetadataColumnsMock).toHaveBeenCalledWith(ORIGINAL_QUERY, {
      metadataColumns: METADATA_COLUMNS,
      extraKeepColumns: ['host.upper'],
    });
    expect(validateEsqlQueryMock).toHaveBeenCalledWith(
      expect.objectContaining({ query: TRANSFORMED_QUERY_WITH_FIELDS })
    );
    expect(ruleExecutionLogger.trace).toHaveBeenCalledWith('Transformed ES|QL query validated');
  });

  it('transforms without extra columns when none are given', async () => {
    const result = await getTransformedQuery({
      originalQuery: ORIGINAL_QUERY,
      ruleExecutionLogger,
      isAggregating: false,
    });

    expect(result).toEqual({ query: TRANSFORMED_QUERY, extraKeepColumns: [] });
    expect(injectMetadataColumnsMock).toHaveBeenCalledWith(ORIGINAL_QUERY, {
      metadataColumns: METADATA_COLUMNS,
      extraKeepColumns: [],
    });
  });

  it('skips validation when query is unchanged by transformation', async () => {
    injectMetadataColumnsMock.mockReturnValue(ORIGINAL_QUERY);

    const result = await getTransformedQuery({
      originalQuery: ORIGINAL_QUERY,
      ruleExecutionLogger,
      isAggregating: false,
    });

    expect(result).toEqual({ query: ORIGINAL_QUERY, extraKeepColumns: [] });
    expect(validateEsqlQueryMock).not.toHaveBeenCalled();
  });

  it('retries without the extra columns when the widened query fails validation', async () => {
    validateEsqlQueryMock.mockImplementation(
      async ({ query }: { query: string }) => query === TRANSFORMED_QUERY
    );

    const result = await getTransformedQuery({
      originalQuery: ORIGINAL_QUERY,
      ruleExecutionLogger,
      isAggregating: false,
      extraKeepColumns: ['host.upper'],
    });

    expect(result).toEqual({ query: TRANSFORMED_QUERY, extraKeepColumns: [] });
    expect(validateEsqlQueryMock).toHaveBeenCalledTimes(2);
    expect(ruleExecutionLogger.warn).toHaveBeenCalledWith(
      'Transformed query with the runtime and alias fields host.upper failed ES|QL validation. Retrying without them.'
    );
  });

  it('falls back to the original query with injectionFailureReason when every candidate fails validation', async () => {
    validateEsqlQueryMock.mockResolvedValue(false);

    const result = await getTransformedQuery({
      originalQuery: ORIGINAL_QUERY,
      ruleExecutionLogger,
      isAggregating: false,
      extraKeepColumns: ['host.upper'],
    });

    expect(result).toEqual({
      query: ORIGINAL_QUERY,
      injectionFailureReason: 'Transformed query failed ES|QL validation',
      extraKeepColumns: [],
    });
    expect(validateEsqlQueryMock).toHaveBeenCalledTimes(2);
  });

  it('returns original query with injectionFailureReason when the injection throws', async () => {
    injectMetadataColumnsMock.mockImplementation(() => {
      throw new Error('Parse error');
    });

    const result = await getTransformedQuery({
      originalQuery: ORIGINAL_QUERY,
      ruleExecutionLogger,
      isAggregating: false,
      extraKeepColumns: ['host.upper'],
    });

    expect(result).toEqual({
      query: ORIGINAL_QUERY,
      injectionFailureReason: 'Parse error',
      extraKeepColumns: [],
    });
    expect(injectMetadataColumnsMock).toHaveBeenCalledTimes(1);
    expect(ruleExecutionLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to inject METADATA _id')
    );
  });
});
