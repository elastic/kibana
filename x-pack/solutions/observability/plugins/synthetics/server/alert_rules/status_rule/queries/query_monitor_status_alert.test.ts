/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsFindResult } from '@kbn/core/server';
import type { Logger } from '@kbn/core/server';
import { getRangeGroups, queryMonitorStatusAlert } from './query_monitor_status_alert';
import type { EncryptedSyntheticsMonitorAttributes } from '../../../../common/runtime_types';
import type { SyntheticsEsClient } from '../../../lib';

// Mock the logger
const createLoggerMock = () => {
  return {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
    trace: jest.fn(),
  } as unknown as Logger;
};

// Mock the ES client
const createEsClientMock = () => {
  return {
    search: jest.fn(),
  } as unknown as SyntheticsEsClient;
};

describe('queryMonitorStatusAlert', () => {
  const esClient = createEsClientMock();
  const logger = createLoggerMock();

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2025-05-27T14:25:00Z'));
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it('returns empty configs when no monitors are found', async () => {
    // Mock ES client to return empty results
    esClient.search = jest.fn().mockResolvedValue({
      body: {
        aggregations: {
          id: {
            buckets: [],
          },
        },
      },
    });

    const result = await queryMonitorStatusAlert({
      esClient,
      monitorLocationIds: ['location1'],
      getRange: () => ({ from: '2025-05-27T13:30:00Z', to: '2025-05-27T14:30:00Z' }),
      isRangeByPeriod: true,
      monitorQueryIds: ['monitor1'],
      numberOfChecks: 3,
      monitorsData: {
        monitor1: { scheduleInMs: 60000, locations: ['location1'], type: 'http' },
      },
      monitors: [],
      logger,
    });

    expect(result).toEqual({
      upConfigs: {},
      downConfigs: {},
      pendingConfigs: {},
      enabledMonitorQueryIds: ['monitor1'],
      configStats: {
        monitor1: { up: 0, down: 0, pending: 0 },
      },
    });

    expect(esClient.search).toHaveBeenCalledWith(
      {
        size: 0,
        query: {
          bool: {
            filter: [
              {
                exists: {
                  field: 'summary',
                },
              },
              {
                range: {
                  '@timestamp': { gte: expect.any(String), lte: expect.any(String) },
                },
              },
              {
                terms: {
                  'monitor.id': ['monitor1'],
                },
              },
              { bool: { must_not: [{ terms: { _tier: ['data_frozen'] } }] } },
              {
                terms: {
                  'observer.name': ['location1'],
                },
              },
            ],
          },
        },
        aggs: {
          id: {
            terms: {
              field: 'monitor.id',
              size: 10000,
            },
            aggs: {
              location: {
                terms: {
                  field: 'observer.name',
                  size: 1,
                },
                aggs: {
                  downChecks: {
                    filter: {
                      range: {
                        'summary.down': {
                          gte: '1',
                        },
                      },
                    },
                  },
                  totalChecks: {
                    top_hits: {
                      size: 3,
                      sort: [
                        {
                          '@timestamp': {
                            order: 'desc',
                          },
                        },
                      ],
                      _source: {
                        includes: [
                          '@timestamp',
                          'summary',
                          'monitor',
                          'observer',
                          'config_id',
                          'error',
                          'agent',
                          'url',
                          'state',
                          'tags',
                          'service',
                          'labels',
                        ],
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      'Monitors status rule query'
    );
  });

  it('classifies monitors as up, down, or pending based on ping data', async () => {
    // Mock ES client to return ping data
    esClient.search = jest.fn().mockResolvedValue({
      body: {
        aggregations: {
          id: {
            buckets: [
              {
                key: 'monitor1',
                location: {
                  buckets: [
                    {
                      key: 'location1',
                      totalChecks: {
                        hits: {
                          hits: [
                            {
                              _source: {
                                '@timestamp': '2025-05-27T14:25:00Z',
                                config_id: 'monitor1',
                                monitor: { id: 'monitor1' },
                                summary: { up: 1, down: 0 },
                              },
                            },
                          ],
                        },
                      },
                      downChecks: { doc_count: 0 },
                    },
                    {
                      key: 'location2',
                      totalChecks: {
                        hits: {
                          hits: [
                            {
                              _source: {
                                '@timestamp': '2025-05-27T14:25:00Z',
                                config_id: 'monitor1',
                                monitor: { id: 'monitor1' },
                                summary: { up: 0, down: 1 },
                              },
                            },
                          ],
                        },
                      },
                      downChecks: { doc_count: 1 },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    });

    // Create monitor data
    const monitors: Array<SavedObjectsFindResult<EncryptedSyntheticsMonitorAttributes>> = [
      {
        id: 'monitor1',
        type: 'synthetics-monitor',
        attributes: {
          name: 'Monitor 1',
          type: 'http',
          locations: [
            { id: 'location1', label: 'Location 1' },
            { id: 'location2', label: 'Location 2' },
            { id: 'location3', label: 'Location 3' }, // This will be pending
          ],
        } as unknown as EncryptedSyntheticsMonitorAttributes,
        references: [],
        created_at: '2025-05-27T12:00:00.000Z',
        updated_at: '2025-05-27T12:00:00.000Z',
        version: '1',
        score: 1,
      },
    ];

    const result = await queryMonitorStatusAlert({
      esClient,
      monitorLocationIds: ['location1', 'location2', 'location3'],
      getRange: () => ({ from: '2025-05-27T13:30:00Z', to: '2025-05-27T14:30:00Z' }),
      isRangeByPeriod: true,
      monitorQueryIds: ['monitor1'],
      numberOfChecks: 3,
      monitorsData: {
        monitor1: {
          scheduleInMs: 300000,
          locations: ['location1', 'location2', 'location3'],
          type: 'http',
        },
      },
      monitors,
      logger,
    });

    // Verify up configs
    expect(Object.keys(result.upConfigs)).toContain('monitor1-location1');
    expect(result.upConfigs['monitor1-location1'].status).toBe('up');

    // Verify down configs
    expect(Object.keys(result.downConfigs)).toContain('monitor1-location2');
    expect(result.downConfigs['monitor1-location2'].status).toBe('down');

    // Verify pending configs (location3 should be pending since it has no ping data)
    expect(Object.keys(result.pendingConfigs)).toContain('monitor1-location3');
    expect(result.pendingConfigs['monitor1-location3'].status).toBe('pending');

    // Verify config stats
    expect(result.configStats.monitor1).toEqual({
      up: 1,
      down: 1,
      pending: 1,
    });
  });

  it.each([true, false])(
    'excludes earlier checks only for the reactivated monitor and locations (latest checks=%s)',
    async (isRangeByPeriod) => {
      const startedAt = '2025-05-27T14:00:00Z';
      const search = jest
        .fn()
        .mockResolvedValue({ body: { aggregations: { id: { buckets: [] } } } });
      esClient.search = search;
      const monitor = {
        scheduleInMs: 300_000,
        type: 'http',
        locations: ['old', 'new', 'readded'],
        cron: { cron: '*/5 * * * *', timezone: 'UTC' },
      };
      await queryMonitorStatusAlert({
        esClient,
        monitorLocationIds: monitor.locations,
        monitorQueryIds: ['mon1', 'mon2'],
        getRange: () => ({ from: '2025-05-27T13:30:00Z', to: 'now' }),
        isRangeByPeriod,
        numberOfChecks: 3,
        monitorsData: {
          mon1: {
            ...monitor,
            startedAtByLocation: {
              old: '2025-05-26T14:00:00Z',
              new: startedAt,
              readded: startedAt,
            },
          },
          mon2: monitor,
        },
        monitors: [],
        logger,
      });
      // Filter before both top_hits and the down-check aggregation so old failures cannot satisfy either threshold.
      expect(search.mock.calls[0][0].query.bool.filter).toContainEqual({
        bool: {
          must_not: [
            {
              bool: {
                filter: [
                  { term: { 'monitor.id': 'mon1' } },
                  { terms: { 'observer.name': ['new', 'readded'] } },
                  { range: { '@timestamp': { lt: startedAt } } },
                ],
              },
            },
          ],
        },
      });
    }
  );

  it.each([
    { monitorCount: 250, locationCount: 1 },
    { monitorCount: 1, locationCount: 250 },
  ])(
    'bounds activation filters for $monitorCount monitors across $locationCount locations',
    async ({ monitorCount, locationCount }) => {
      const search = jest
        .fn()
        .mockResolvedValue({ body: { aggregations: { id: { buckets: [] } } } });
      esClient.search = search;
      const ids = Array.from({ length: monitorCount }, (_, index) => String(index));
      const locations = Array.from({ length: locationCount }, (_, index) => String(index));
      const monitor = {
        scheduleInMs: 300_000,
        type: 'http',
        locations,
        cron: { cron: '*/5 * * * *', timezone: 'UTC' },
        startedAtByLocation: Object.fromEntries(
          locations.map((location, index) => [
            location,
            new Date(Date.now() - index * 1000).toISOString(),
          ])
        ),
      };
      await queryMonitorStatusAlert({
        esClient,
        monitorLocationIds: locations,
        monitorQueryIds: ids,
        getRange: () => ({ from: '2025-05-27T13:30:00Z', to: 'now' }),
        isRangeByPeriod: true,
        numberOfChecks: 3,
        monitorsData: Object.fromEntries(ids.map((id) => [id, monitor])),
        monitors: [],
        logger,
      });
      expect(search).toHaveBeenCalledTimes(2);
      const filters = search.mock.calls.map(([params]) => params.query.bool.filter);
      const field = monitorCount > 1 ? 'monitor.id' : 'observer.name';
      const queried = filters.flatMap(
        (page) =>
          page.find((clause: { terms?: Record<string, string[]> }) => clause.terms?.[field]).terms[
            field
          ]
      );
      expect(queried).toEqual(monitorCount > 1 ? ids : locations);
    }
  );

  describe('getRangeGroups', () => {
    const minute = 60 * 1000;
    const monitorsData = {
      oneMinute: { scheduleInMs: minute, locations: ['location1'], type: 'http' },
      fourHours: { scheduleInMs: 240 * minute, locations: ['location1'], type: 'http' },
      weekdays: { scheduleInMs: 4320 * minute, locations: ['location1'], type: 'http' },
      weekly: { scheduleInMs: 10080 * minute, locations: ['location1'], type: 'http' },
      alsoWeekdays: { scheduleInMs: 4320 * minute, locations: ['location1'], type: 'http' },
    };
    const daily = (timezone: string) => ({
      scheduleInMs: 1440 * minute,
      locations: ['location1'],
      type: 'http',
      cron: { cron: '30 9 * * *', timezone },
    });
    const getRange = (periodMs: number) => ({ from: `now-${periodMs / minute}m`, to: 'now' });

    it('keeps interval monitors on one range, and gives each longer cron period its own', () => {
      expect(
        getRangeGroups({
          monitorQueryIds: Object.keys(monitorsData),
          monitorsData,
          getRange,
          isRangeByPeriod: true,
        })
      ).toEqual([
        { range: { from: 'now-240m', to: 'now' }, monitorQueryIds: ['oneMinute', 'fourHours'] },
        { range: { from: 'now-4320m', to: 'now' }, monitorQueryIds: ['weekdays', 'alsoWeekdays'] },
        { range: { from: 'now-10080m', to: 'now' }, monitorQueryIds: ['weekly'] },
      ]);
    });

    it('uses one range for every monitor when the range does not depend on the period', () => {
      const timeWindow = jest.fn(() => ({ from: 'now-10m', to: 'now' }));
      expect(
        getRangeGroups({
          monitorQueryIds: Object.keys(monitorsData),
          monitorsData,
          getRange: timeWindow,
          isRangeByPeriod: false,
        })
      ).toEqual([
        { range: { from: 'now-10m', to: 'now' }, monitorQueryIds: Object.keys(monitorsData) },
      ]);
      expect(timeWindow).toHaveBeenCalledTimes(1);
    });

    it('adds an hour for cron monitors in a time zone other than UTC, for when clocks go back', () => {
      expect(
        getRangeGroups({
          monitorQueryIds: ['utc', 'newYork'],
          monitorsData: { utc: daily('UTC'), newYork: daily('America/New_York') },
          getRange,
          isRangeByPeriod: true,
        })
      ).toEqual([
        { range: { from: 'now-1440m', to: 'now' }, monitorQueryIds: ['utc'] },
        { range: { from: 'now-1500m', to: 'now' }, monitorQueryIds: ['newYork'] },
      ]);
    });

    it('searches past a skipped spring-forward run through the next grace period', () => {
      jest.setSystemTime(new Date('2026-03-09T06:30:30Z'));
      const monitor = daily('America/New_York');
      monitor.cron.cron = '30 2 * * *';
      expect(
        getRangeGroups({
          monitorQueryIds: ['skipped'],
          monitorsData: { skipped: monitor },
          getRange,
          isRangeByPeriod: true,
        })
      ).toEqual([{ range: { from: 'now-2940m', to: 'now' }, monitorQueryIds: ['skipped'] }]);
    });

    it('retains the first of two failed daily checks after a skipped 02:30 run', () => {
      const monitor = daily('America/New_York');
      monitor.cron.cron = '30 2 * * *';
      const rangeStart = () =>
        getRangeGroups({
          monitorQueryIds: ['daily'],
          monitorsData: { daily: monitor },
          numberOfChecks: 2,
          getRange: (period) => ({
            from: new Date(Date.now() - 2 * period).toISOString(),
            to: 'now',
          }),
          isRangeByPeriod: true,
        })[0].range.from;

      // The March 7 and 9 pings are still the last two checks until March 10.
      jest.setSystemTime(new Date('2026-03-09T15:00:00Z'));
      expect(Date.parse(rangeStart())).toBeLessThanOrEqual(Date.parse('2026-03-07T07:30:00Z'));
      jest.setSystemTime(new Date('2026-03-10T15:00:00Z'));
      expect(rangeStart()).toEqual('2026-03-08T13:00:00.000Z');
    });

    it('returns no group without monitors', () => {
      expect(
        getRangeGroups({ monitorQueryIds: [], monitorsData, getRange, isRangeByPeriod: false })
      ).toEqual([]);
    });

    it.each([
      {
        name: 'queries each range separately',
        monitorLocationIds: ['location1'],
        monitorQueryIds: ['oneMinute', 'weekly'],
        expected: [
          { from: 'now-1m', ids: ['oneMinute'] },
          { from: 'now-10080m', ids: ['weekly'] },
        ],
      },
      {
        name: 'paginates each range independently when only one monitor fits per page',
        monitorLocationIds: Array.from({ length: 5001 }, (_, index) => String(index)),
        monitorQueryIds: ['oneMinute', 'fourHours', 'weekly'],
        expected: [
          { from: 'now-240m', ids: ['oneMinute'] },
          { from: 'now-240m', ids: ['fourHours'] },
          { from: 'now-10080m', ids: ['weekly'] },
        ],
      },
    ])('$name', async ({ monitorLocationIds, monitorQueryIds, expected }) => {
      esClient.search = jest
        .fn()
        .mockResolvedValue({ body: { aggregations: { id: { buckets: [] } } } });

      await queryMonitorStatusAlert({
        esClient,
        monitorLocationIds,
        getRange,
        isRangeByPeriod: true,
        monitorQueryIds,
        numberOfChecks: 1,
        monitorsData,
        monitors: [],
        logger,
      });

      const searched = (esClient.search as jest.Mock).mock.calls.map(([params]) => {
        const { filter } = params.query.bool;
        return {
          from: filter.find((f: any) => f.range?.['@timestamp']).range['@timestamp'].gte,
          ids: filter.find((f: any) => f.terms?.['monitor.id']).terms['monitor.id'],
        };
      });
      expect(searched).toEqual(expected);
    });
  });
});
