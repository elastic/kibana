/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { Duration, DurationUnit } from '@kbn/slo-schema';
import type { SLOSettings } from '../domain/models';
import { createSLO, createSLOWithCalendarTimeWindow } from './fixtures/slo';
import { monthlyCalendarAligned } from './fixtures/time_window';
import { SLODataPurger } from './slo_data_purger';

const ROLLUP_INDEX = '.slo-observability.sli-v3*';
const SUMMARY_INDEX = '.slo-observability.summary-v3*';
const COMMON_PARAMS = { wait_for_completion: false, conflicts: 'proceed', slices: 'auto' };
const INVALID_PURGE_POLICY_MESSAGE =
  'The provided purge policy is invalid. At least one SLO has a time window that is longer than the provided purge policy.';

const settings: SLOSettings = {
  useAllRemoteClusters: false,
  selectedRemoteClusters: [],
  staleThresholdInHours: 48,
  staleInstancesCleanupEnabled: false,
};

describe('SLODataPurger', () => {
  let mockEsClient: jest.Mocked<ElasticsearchClient>;
  let purger: SLODataPurger;

  jest.useFakeTimers().setSystemTime(new Date('2025-04-24'));

  beforeEach(() => {
    mockEsClient = elasticsearchServiceMock.createElasticsearchClient();
    purger = new SLODataPurger(mockEsClient);
  });

  describe('deleteSloData', () => {
    it('deletes the rollup and summary data of the given SLOs', async () => {
      const { signal } = new AbortController();

      await purger.deleteSloData(['slo-1', 'slo-2'], { signal });

      const query = { bool: { filter: [{ terms: { 'slo.id': ['slo-1', 'slo-2'] } }] } };
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledTimes(2);
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        { ...COMMON_PARAMS, index: ROLLUP_INDEX, refresh: false, query },
        { signal }
      );
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        { ...COMMON_PARAMS, index: SUMMARY_INDEX, refresh: true, query },
        { signal }
      );
    });

    it('does not delete anything without SLO ids', async () => {
      await purger.deleteSloData([]);

      expect(mockEsClient.deleteByQuery).not.toHaveBeenCalled();
    });
  });

  describe('deleteRevisionData', () => {
    it('deletes the rollup and summary data of the SLO revision', async () => {
      const { signal } = new AbortController();

      await purger.deleteRevisionData({ id: 'slo-1', revision: 3 }, { signal });

      const query = {
        bool: { filter: [{ term: { 'slo.id': 'slo-1' } }, { term: { 'slo.revision': 3 } }] },
      };
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledTimes(2);
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        { ...COMMON_PARAMS, index: ROLLUP_INDEX, refresh: false, query },
        { signal }
      );
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        { ...COMMON_PARAMS, index: SUMMARY_INDEX, refresh: true, query },
        { signal }
      );
    });
  });

  describe('deleteInstances', () => {
    const instanceQuery = (pairs: Array<[string, string]>) => ({
      bool: {
        should: pairs.map(([sloId, instanceId]) => ({
          bool: {
            filter: [{ term: { 'slo.id': sloId } }, { term: { 'slo.instanceId': instanceId } }],
          },
        })),
      },
    });

    it("forbids deleting an SLO with an '*' (all) instance id", async () => {
      await expect(
        purger.deleteInstances([
          { sloId: 'first', instanceId: 'irrelevant' },
          { sloId: 'second', instanceId: '*' },
        ])
      ).rejects.toThrow("Cannot delete an SLO instance '*'");

      expect(mockEsClient.deleteByQuery).not.toHaveBeenCalled();
    });

    it('deletes the rollup and the summary data for each tuple', async () => {
      await purger.deleteInstances([
        { sloId: 'first', instanceId: 'host-foo' },
        { sloId: 'second', instanceId: 'host-foo' },
        { sloId: 'third', instanceId: 'cluster-eu' },
      ]);

      const query = instanceQuery([
        ['first', 'host-foo'],
        ['second', 'host-foo'],
        ['third', 'cluster-eu'],
      ]);
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledTimes(2);
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        { ...COMMON_PARAMS, index: ROLLUP_INDEX, refresh: false, query },
        undefined
      );
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        { ...COMMON_PARAMS, index: SUMMARY_INDEX, refresh: true, query },
        undefined
      );
    });

    it('only deletes the rollup data of the instances not excluding it', async () => {
      await purger.deleteInstances([
        { sloId: 'first', instanceId: 'host-foo', excludeRollup: true },
        { sloId: 'second', instanceId: 'host-bar' },
      ]);

      expect(mockEsClient.deleteByQuery).toHaveBeenCalledTimes(2);
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        {
          ...COMMON_PARAMS,
          index: ROLLUP_INDEX,
          refresh: false,
          query: instanceQuery([['second', 'host-bar']]),
        },
        undefined
      );
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        {
          ...COMMON_PARAMS,
          index: SUMMARY_INDEX,
          refresh: true,
          query: instanceQuery([
            ['first', 'host-foo'],
            ['second', 'host-bar'],
          ]),
        },
        undefined
      );
    });

    it('does not delete any rollup data when every instance excludes the rollup data', async () => {
      await purger.deleteInstances([
        { sloId: 'first', instanceId: 'host-foo', excludeRollup: true },
        { sloId: 'second', instanceId: 'host-bar', excludeRollup: true },
      ]);

      expect(mockEsClient.deleteByQuery).toHaveBeenCalledTimes(1);
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        expect.objectContaining({ index: SUMMARY_INDEX }),
        undefined
      );
    });

    it('does not delete anything without instances', async () => {
      await purger.deleteInstances([]);

      expect(mockEsClient.deleteByQuery).not.toHaveBeenCalled();
    });
  });

  describe('purgeRollupData', () => {
    const rollupPurgeQuery = (sloId: string, lte: string) => ({
      bool: {
        filter: [{ terms: { 'slo.id': [sloId] } }, { range: { '@timestamp': { lte } } }],
      },
    });

    it.each([
      {
        name: 'older than 30 days for a 7 days rolling SLO',
        slo: createSLO({ id: 'test1' }),
        purgePolicy: { purgeType: 'fixed_age' as const, age: new Duration(30, DurationUnit.Day) },
        lte: 'now-30d',
      },
      {
        name: 'older than 2 weeks for a weekly calendar aligned SLO',
        slo: createSLOWithCalendarTimeWindow({ id: 'test2' }),
        purgePolicy: { purgeType: 'fixed_age' as const, age: new Duration(2, DurationUnit.Week) },
        lte: 'now-2w',
      },
      {
        name: 'before a timestamp for a monthly calendar aligned SLO',
        slo: createSLO({ id: 'test3', timeWindow: monthlyCalendarAligned() }),
        purgePolicy: {
          purgeType: 'fixed_time' as const,
          timestamp: new Date('2025-03-01T00:00:00Z'),
        },
        lte: '2025-03-01T00:00:00.000Z',
      },
      {
        name: 'before a timestamp for a weekly calendar aligned SLO',
        slo: createSLOWithCalendarTimeWindow({ id: 'test4' }),
        purgePolicy: {
          purgeType: 'fixed_time' as const,
          timestamp: new Date('2025-04-01T00:00:00Z'),
        },
        lte: '2025-04-01T00:00:00.000Z',
      },
    ])('purges the rollup data $name', async ({ slo, purgePolicy, lte }) => {
      mockEsClient.deleteByQuery.mockResolvedValueOnce({ task: 'task-id' });

      const response = await purger.purgeRollupData({ list: [slo.id], purgePolicy }, [slo]);

      expect(response).toEqual({ taskId: 'task-id' });
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledTimes(1);
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        {
          ...COMMON_PARAMS,
          index: ROLLUP_INDEX,
          refresh: false,
          query: rollupPurgeQuery(slo.id, lte),
        },
        undefined
      );
    });

    it('purges recently added rollup data when forced', async () => {
      const slo = createSLOWithCalendarTimeWindow({ id: 'test5' });

      await purger.purgeRollupData(
        {
          list: [slo.id],
          purgePolicy: { purgeType: 'fixed_age', age: new Duration(1, DurationUnit.Day) },
          force: true,
        },
        [slo]
      );

      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        expect.objectContaining({ query: rollupPurgeQuery(slo.id, 'now-1d') }),
        undefined
      );
    });

    it.each([
      {
        name: 'an age shorter than a rolling time window',
        slo: createSLO({ id: 'test1' }),
        purgePolicy: { purgeType: 'fixed_age' as const, age: new Duration(3, DurationUnit.Day) },
      },
      {
        name: 'an age shorter than a calendar aligned time window',
        slo: createSLOWithCalendarTimeWindow({ id: 'test2' }),
        purgePolicy: { purgeType: 'fixed_age' as const, age: new Duration(1, DurationUnit.Day) },
      },
      {
        name: 'a timestamp within a calendar aligned time window',
        slo: createSLOWithCalendarTimeWindow({ id: 'test3' }),
        purgePolicy: { purgeType: 'fixed_time' as const, timestamp: new Date() },
      },
    ])('rejects $name', async ({ slo, purgePolicy }) => {
      await expect(purger.purgeRollupData({ list: [slo.id], purgePolicy }, [slo])).rejects.toThrow(
        INVALID_PURGE_POLICY_MESSAGE
      );

      expect(mockEsClient.deleteByQuery).not.toHaveBeenCalled();
    });
  });

  describe('purgeStaleInstances', () => {
    const staleQuery = (lte: string, sloIds?: string[]) => ({
      bool: {
        filter: [
          { term: { spaceId: 'default' } },
          { range: { summaryUpdatedAt: { lte } } },
          ...(sloIds ? [{ terms: { 'slo.id': sloIds } }] : []),
        ],
      },
    });

    it('purges the stale instances of the space using the default stale threshold', async () => {
      mockEsClient.deleteByQuery.mockResolvedValueOnce({ task: 'task-id' });

      const response = await purger.purgeStaleInstances({}, { spaceId: 'default', settings });

      expect(response).toEqual({ taskId: 'task-id' });
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledTimes(1);
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        { ...COMMON_PARAMS, index: SUMMARY_INDEX, refresh: true, query: staleQuery('now-48h') },
        undefined
      );
    });

    it('only purges the stale instances of the listed SLOs', async () => {
      await purger.purgeStaleInstances(
        { list: ['slo-1', 'slo-2'], staleDuration: new Duration(3, DurationUnit.Day) },
        { spaceId: 'default', settings }
      );

      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        expect.objectContaining({ query: staleQuery('now-3d', ['slo-1', 'slo-2']) }),
        undefined
      );
    });

    it('rejects a stale duration shorter than the stale threshold', async () => {
      await expect(
        purger.purgeStaleInstances(
          { staleDuration: new Duration(1, DurationUnit.Hour) },
          { spaceId: 'default', settings }
        )
      ).rejects.toThrow(
        'staleDuration cannot be shorter than the overall SLO stale threshold of [48h]. Use force=true to override.'
      );

      expect(mockEsClient.deleteByQuery).not.toHaveBeenCalled();
    });

    it('accepts a stale duration shorter than the stale threshold when forced', async () => {
      await purger.purgeStaleInstances(
        { staleDuration: new Duration(1, DurationUnit.Hour), force: true },
        { spaceId: 'default', settings }
      );

      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        expect.objectContaining({ query: staleQuery('now-1h') }),
        undefined
      );
    });
  });
});
