/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { ruleExecutionLogMock } from '../../rule_monitoring/mocks';
import type { RuleParams } from '../../rule_schema';
import { getQueryRuleParams, getMlRuleParams, getThreatRuleParams } from '../../rule_schema/mocks';
import { runExecutionValidation } from './run_execution_validation';

const mockGetIndexPatternMatches = jest.fn();
jest.mock('@kbn/data-views-plugin/server', () => ({
  IndexPatternsFetcher: jest.fn().mockImplementation(() => ({
    getIndexPatternMatches: mockGetIndexPatternMatches,
  })),
}));

jest.mock('../utils/utils', () => ({
  ...jest.requireActual('../utils/utils'),
  hasTimestampFields: jest.fn().mockResolvedValue({ warningMessage: undefined }),
  checkForFrozenIndices: jest.fn().mockResolvedValue([]),
}));

describe('runExecutionValidation', () => {
  let scopedClusterClient: ReturnType<typeof elasticsearchServiceMock.createScopedClusterClient>;
  let ruleExecutionLogger: ReturnType<typeof ruleExecutionLogMock.forExecutors.create>;

  const mockFieldCaps = (fields: Record<string, Record<string, unknown>>) => {
    scopedClusterClient.asCurrentUser.fieldCaps.mockResolvedValue({
      body: { indices: ['auditbeat-1'], fields },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
  };

  const run = (
    params: RuleParams = getQueryRuleParams(),
    secondaryTimestamp: string | undefined = undefined
  ) =>
    runExecutionValidation({
      params,
      inputIndex: ['auditbeat-*'],
      ruleName: 'test-rule',
      scopedClusterClient,
      runtimeMappings: undefined,
      primaryTimestamp: '@timestamp',
      secondaryTimestamp,
      ruleExecutionLogger,
      isServerless: false,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetIndexPatternMatches.mockResolvedValue({
      matchedIndexPatterns: ['auditbeat-*'],
      matchedIndices: ['auditbeat-1'],
    });
    scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
    ruleExecutionLogger = ruleExecutionLogMock.forExecutors.create();
  });

  describe('skipExecution', () => {
    const noMatch = () =>
      mockGetIndexPatternMatches.mockResolvedValue({
        matchedIndexPatterns: [],
        matchedIndices: [],
      });
    const resolvesTo = (resolved: {
      indices?: unknown[];
      aliases?: unknown[];
      data_streams?: unknown[];
    }) =>
      scopedClusterClient.asCurrentUser.indices.resolveIndex.mockResolvedValue({
        indices: [],
        aliases: [],
        data_streams: [],
        ...resolved,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);

    it('runs the rule when field capabilities match nothing but the index exists', async () => {
      // A read block or an index without an available shard makes field caps fail, which the
      // fetcher reports as "no match". The run must go on so that the search fails with the
      // real error and the window is recorded as a gap, instead of being skipped silently.
      noMatch();
      resolvesTo({ indices: [{ name: 'auditbeat-1', attributes: ['open'] }] });

      const result = await run();

      expect(result.skipExecution).toEqual(false);
      expect(result.warnings).not.toContainEqual(
        expect.stringContaining('Unable to find matching indices')
      );
      expect(scopedClusterClient.asCurrentUser.indices.resolveIndex).toHaveBeenCalledWith(
        expect.objectContaining({ name: ['auditbeat-*'] })
      );
    });

    it('runs the rule when the pattern resolves only to an alias or a data stream', async () => {
      noMatch();
      resolvesTo({ data_streams: [{ name: 'logs-auditbeat', backing_indices: [] }] });

      expect((await run()).skipExecution).toEqual(false);
    });

    it('skips the run with a warning when nothing resolves', async () => {
      noMatch();
      resolvesTo({});

      const result = await run();

      expect(result.skipExecution).toEqual(true);
      expect(result.warnings).toEqual([
        expect.stringContaining('Unable to find matching indices for rule test-rule'),
      ]);
    });

    it('skips the run as before when the names cannot be resolved', async () => {
      noMatch();
      scopedClusterClient.asCurrentUser.indices.resolveIndex.mockRejectedValue(
        new Error('security_exception: missing view_index_metadata')
      );

      const result = await run();

      expect(result.skipExecution).toEqual(true);
      expect(result.warnings).toEqual([
        expect.stringContaining('Unable to find matching indices for rule test-rule'),
      ]);
    });

    it('does not resolve names when field capabilities matched', async () => {
      await run();

      expect(scopedClusterClient.asCurrentUser.indices.resolveIndex).not.toHaveBeenCalled();
    });

    describe('threat indicator index', () => {
      const threatIndex = ['threat-*'];
      const noThreatMatch = () =>
        mockGetIndexPatternMatches.mockImplementation(async (patterns: string[]) =>
          patterns === threatIndex
            ? { matchedIndexPatterns: [], matchedIndices: [] }
            : { matchedIndexPatterns: ['auditbeat-*'], matchedIndices: ['auditbeat-1'] }
        );

      it('runs the rule when the threat index exists but field capabilities match nothing', async () => {
        noThreatMatch();
        resolvesTo({ indices: [{ name: 'threat-1', attributes: ['open'] }] });

        const result = await run(getThreatRuleParams({ threatIndex }));

        expect(result.skipExecution).toEqual(false);
        expect(result.warnings).not.toContainEqual(
          expect.stringContaining('Unable to find matching threat indicator indices')
        );
        expect(scopedClusterClient.asCurrentUser.indices.resolveIndex).toHaveBeenCalledWith(
          expect.objectContaining({ name: threatIndex })
        );
      });

      it('skips the run with a warning when the threat index does not exist', async () => {
        noThreatMatch();
        resolvesTo({});

        const result = await run(getThreatRuleParams({ threatIndex }));

        expect(result.skipExecution).toEqual(true);
        expect(result.warnings).toEqual([
          expect.stringContaining(
            'Unable to find matching threat indicator indices for rule test-rule'
          ),
        ]);
      });
    });
  });

  describe('dateNanosTimestampFields', () => {
    it('collects the primary timestamp when it is mapped as date_nanos', async () => {
      mockFieldCaps({ '@timestamp': { date_nanos: { type: 'date_nanos' } } });
      const result = await run();
      expect(result.dateNanosTimestampFields).toEqual(['@timestamp']);
    });

    it('collects a field mixing date and date_nanos mappings', async () => {
      mockFieldCaps({
        '@timestamp': { date: { type: 'date' }, date_nanos: { type: 'date_nanos' } },
      });
      const result = await run();
      expect(result.dateNanosTimestampFields).toEqual(['@timestamp']);
      expect(result.mixedTimestampFields).toEqual(['@timestamp']);
    });

    it('collects a field mixing date_nanos and unmapped indices without marking it mixed', async () => {
      mockFieldCaps({
        '@timestamp': { date: { type: 'date' } },
        'event.ingested': {
          date_nanos: { type: 'date_nanos' },
          unmapped: { type: 'unmapped' },
        },
      });
      const result = await run(getQueryRuleParams(), 'event.ingested');
      expect(result.dateNanosTimestampFields).toEqual(['event.ingested']);
      expect(result.mixedTimestampFields).toEqual([]);
    });

    it('collects only the secondary timestamp when it alone is mapped as date_nanos', async () => {
      mockFieldCaps({
        '@timestamp': { date: { type: 'date' } },
        'event.ingested': { date_nanos: { type: 'date_nanos' } },
      });
      const result = await run(getQueryRuleParams(), 'event.ingested');
      expect(result.dateNanosTimestampFields).toEqual(['event.ingested']);
      expect(result.mixedTimestampFields).toEqual([]);
    });

    it('is empty when timestamps are mapped as date only', async () => {
      mockFieldCaps({ '@timestamp': { date: { type: 'date' } } });
      const result = await run();
      expect(result.dateNanosTimestampFields).toEqual([]);
      expect(result.mixedTimestampFields).toEqual([]);
    });

    it('is empty when the timestamp field is unmapped', async () => {
      mockFieldCaps({ '@timestamp': { unmapped: { type: 'unmapped' } } });
      const result = await run();
      expect(result.dateNanosTimestampFields).toEqual([]);
    });

    it('is empty when the fieldCaps request fails', async () => {
      scopedClusterClient.asCurrentUser.fieldCaps.mockRejectedValue(new Error('boom'));
      const result = await run();
      expect(result.dateNanosTimestampFields).toEqual([]);
      expect(result.warnings).toEqual([
        expect.stringContaining('Timestamp fields check failed to execute'),
      ]);
    });

    it('is empty for machine learning rules', async () => {
      const result = await run(getMlRuleParams());
      expect(result.dateNanosTimestampFields).toEqual([]);
      expect(scopedClusterClient.asCurrentUser.fieldCaps).not.toHaveBeenCalled();
    });
  });
});
