/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../common/indices';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { mobileTimeFilter } from '../../lib/esql';
import { getMobileKpis } from './get_mobile_kpis';

const HOUR = 60 * 60 * 1000;

describe('getMobileKpis', () => {
  it('has no data, and no values, without mobile documents', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(
      esqlResponse([{ docs: 0, sessions: 0, users: 0, exceptions: 0 }])
    );

    const kpis = await getMobileKpis({
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'shop-mobile' },
      start: 0,
      end: HOUR,
    });

    expect(kpis.hasData).toBe(false);
    expect(kpis.crashRate).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.crashFreeSessions).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.crashFreeUsers).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.errorRate.value).toBeNull();
    expect(kpis.coldStart).toEqual({
      value: null,
      previous: null,
      delta: null,
      count: 0,
      previousCount: 0,
    });
  });

  it('compares the average cold and warm start with the previous period, with their counts', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          {
            docs: 20,
            sessions: 4,
            users: 2,
            exceptions: 0,
            cold_start: 2000,
            cold_starts: 3,
            warm_start: 400,
            warm_starts: 2,
          },
        ])
      )
      // No warm start in the previous period: ES|QL drops the columns that are null in every row
      .mockResolvedValueOnce(
        esqlResponse([
          { docs: 10, sessions: 2, users: 2, exceptions: 0, cold_start: 1500, cold_starts: 2 },
        ])
      )
      .mockResolvedValue(esqlResponse([]));

    const kpis = await getMobileKpis({
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'shop-mobile' },
      start: HOUR,
      end: 2 * HOUR,
    });

    expect(kpis.coldStart).toEqual({
      value: 2000,
      previous: 1500,
      delta: 500,
      count: 3,
      previousCount: 2,
    });
    expect(kpis.warmStart).toEqual({
      value: 400,
      previous: null,
      delta: null,
      count: 2,
      previousCount: 0,
    });
  });

  it('compares the period with the previous one on the OS, and lists the picker options', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          {
            docs: 20,
            sessions: 4,
            users: 2,
            exceptions: 2,
            crashed_sessions: 1,
            crashed_users: 1,
          },
        ])
      )
      .mockResolvedValueOnce(esqlResponse([{ docs: 10, sessions: 2, users: 2, exceptions: 0 }]))
      .mockResolvedValueOnce(
        esqlResponse([
          { sessions: 4, release: '1.0.0' },
          { sessions: 3, release: '1.1.0' },
        ])
      )
      .mockResolvedValueOnce(
        esqlResponse([
          { sessions: 3, os_name: 'iOS', platform: 'ios' },
          { sessions: 1, os_name: 'iPadOS', platform: 'ios' },
          { sessions: 1, os_name: null, platform: 'android' },
        ])
      )
      .mockResolvedValueOnce(esqlResponse([{ docs: 20, 'service.environment': 'production' }]));

    const kpis = await getMobileKpis({
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'shop-mobile', osName: 'iOS' },
      start: HOUR,
      end: 2 * HOUR,
      environment: 'production',
    });

    expect(kpis).toEqual(
      expect.objectContaining({
        hasData: true,
        sessions: { value: 4, previous: 2, delta: 2 },
        users: { value: 2, previous: 2, delta: 0 },
        crashRate: { value: 0.25, previous: 0, delta: 0.25 },
        crashFreeSessions: { value: 0.75, previous: 1, delta: -0.25 },
        crashFreeUsers: { value: 0.5, previous: 1, delta: -0.5 },
        errorRate: { value: 0.5, previous: 0, delta: 0.5 },
        // The picker options, with the sessions their queries count.
        releases: [
          { key: '1.0.0', count: 4 },
          { key: '1.1.0', count: 3 },
        ],
        osNames: [
          { key: 'iOS', count: 3 },
          { key: 'iPadOS', count: 1 },
        ],
        platforms: ['android', 'ios'],
        environments: ['production'],
      })
    );
    const [[currentRequest], [previousRequest], [releasesRequest], [osRequest]] =
      client.esql.query.mock.calls;
    // Both periods read the crashes sent after them, so delayed iOS crashes land in their crash period.
    expect(currentRequest.filter).toEqual(mobileTimeFilter(HOUR, 2 * HOUR, 'production'));
    expect(previousRequest.filter).toEqual(mobileTimeFilter(0, HOUR, 'production'));
    expect(previousRequest.params).toEqual([
      { service_name: 'shop-mobile' },
      { os_name: 'iOS' },
      { range_start: new Date(0).toISOString() },
      { range_end: new Date(HOUR).toISOString() },
    ]);
    const rangeParams = [
      { range_start: new Date(HOUR).toISOString() },
      { range_end: new Date(2 * HOUR).toISOString() },
    ];
    // The routes send the values as params.
    expect(currentRequest.params).toEqual([
      { service_name: 'shop-mobile' },
      { os_name: 'iOS' },
      ...rangeParams,
    ]);
    // The releases are those of the OS; the OS names are all of them.
    expect(releasesRequest.params).toEqual([
      { service_name: 'shop-mobile' },
      { os_name: 'iOS' },
      ...rangeParams,
    ]);
    expect(osRequest.params).toEqual([{ service_name: 'shop-mobile' }, ...rangeParams]);
    // The page builds its Discover query from its URL, so the response has none.
    expect(kpis).not.toHaveProperty('esql');
  });
});
