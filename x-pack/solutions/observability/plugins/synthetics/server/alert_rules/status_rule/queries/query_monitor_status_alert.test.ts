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

  describe('getRangeGroups', () => {
    const minute = 60 * 1000;
    const weekdayCron = { cron: '0 9 * * 1-5', timezone: 'UTC' };
    const weeklyCron = { cron: '0 9 * * 1', timezone: 'UTC' };
    const monitorsData = {
      oneMinute: { scheduleInMs: minute, locations: ['location1'], type: 'http' },
      fourHours: { scheduleInMs: 240 * minute, locations: ['location1'], type: 'http' },
      weekdays: {
        scheduleInMs: 4320 * minute,
        locations: ['location1'],
        type: 'http',
        cron: weekdayCron,
      },
      weekly: {
        scheduleInMs: 10080 * minute,
        locations: ['location1'],
        type: 'http',
        cron: weeklyCron,
      },
      alsoWeekdays: {
        scheduleInMs: 4300 * minute,
        locations: ['location1'],
        type: 'http',
        cron: weekdayCron,
      },
    };
    const daily = (timezone: string) => ({
      scheduleInMs: 1440 * minute,
      locations: ['location1'],
      type: 'http',
      cron: { cron: '30 9 * * *', timezone },
    });
    const getRange = (periodMs: number) => ({ from: `now-${periodMs / minute}m`, to: 'now' });

    it('keeps interval monitors on one range, and groups cron monitors by the days in their gap', () => {
      expect(
        getRangeGroups({
          monitorQueryIds: Object.keys(monitorsData),
          monitorsData,
          getRange,
          isRangeByPeriod: true,
        })
      ).toEqual([
        { range: { from: 'now-240m', to: 'now' }, monitorQueryIds: ['oneMinute', 'fourHours'] },
        { range: { from: 'now-8640m', to: 'now' }, monitorQueryIds: ['weekdays', 'alsoWeekdays'] },
        { range: { from: 'now-20160m', to: 'now' }, monitorQueryIds: ['weekly'] },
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

    it('limits the number of searches however many different gaps there are', () => {
      const hourlyGaps = Object.fromEntries(
        Array.from({ length: 7 * 24 }, (_, index) => [
          `gap-${index + 1}h`,
          { ...daily('UTC'), scheduleInMs: (index + 1) * 60 * minute },
        ])
      );
      const groups = getRangeGroups({
        monitorQueryIds: Object.keys(hourlyGaps),
        monitorsData: hourlyGaps,
        getRange,
        isRangeByPeriod: true,
      });
      expect(groups).toHaveLength(8);
      expect(groups.flatMap(({ monitorQueryIds }) => monitorQueryIds)).toHaveLength(7 * 24);
    });

    it('covers the last run until the next one is overdue when clocks skip a run', () => {
      // 02:30 does not exist on March 8, so the run after March 7 is overdue on March 9 at 07:00Z.
      jest.setSystemTime(new Date('2026-03-09T07:00:00Z'));
      const monitor = daily('America/New_York');
      monitor.cron.cron = '30 2 * * *';
      const [{ range }] = getRangeGroups({
        monitorQueryIds: ['skipped'],
        monitorsData: { skipped: monitor },
        getRange: (period) => ({ from: new Date(Date.now() - period).toISOString(), to: 'now' }),
        isRangeByPeriod: true,
      });
      expect(Date.parse(range.from)).toBeLessThanOrEqual(Date.parse('2026-03-07T07:30:00Z'));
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
      jest.setSystemTime(new Date('2026-03-10T06:59:00Z'));
      expect(Date.parse(rangeStart())).toBeLessThanOrEqual(Date.parse('2026-03-07T07:30:00Z'));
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
          { from: 'now-20160m', ids: ['weekly'] },
        ],
      },
      {
        name: 'paginates each range independently when only one monitor fits per page',
        monitorLocationIds: Array.from({ length: 5001 }, (_, index) => String(index)),
        monitorQueryIds: ['oneMinute', 'fourHours', 'weekly'],
        expected: [
          { from: 'now-240m', ids: ['oneMinute'] },
          { from: 'now-240m', ids: ['fourHours'] },
          { from: 'now-20160m', ids: ['weekly'] },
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
