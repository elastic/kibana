/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutTestConfig } from '../types';
import {
  getUnhealthyKibanaServices,
  readElasticsearchHealth,
  readKibanaHealth,
  waitForHealthyStack,
} from './stack_health';

const testConfig = {
  hosts: { kibana: 'http://localhost:5620/', elasticsearch: 'http://localhost:9220' },
  auth: { username: 'elastic', password: 'changeme' },
} as ScoutTestConfig;

const available = { level: 'available', summary: 'All services are available' };
const healthyKibana = {
  status: { overall: available, core: { elasticsearch: available, savedObjects: available } },
  version: { number: '9.7.0' },
};
const migratingKibana = {
  status: {
    overall: { level: 'unavailable', summary: '1 service is unavailable: savedObjects' },
    core: {
      elasticsearch: available,
      savedObjects: { level: 'unavailable', summary: 'Waiting for SavedObjects migrations' },
    },
    plugins: { taskManager: { level: 'degraded', summary: 'Task Manager is unhealthy' } },
  },
};

const jsonResponse = (status: number, body: object): Response =>
  new Response(JSON.stringify(body), { status });

/** Answers every request by its URL: Kibana status requests in the given order, Elasticsearch always the same. */
const mockStack = (
  kibanaAnswers: Array<() => Response>,
  esHealth: object = { status: 'yellow' }
) => {
  let kibanaCalls = 0;
  return jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
    if (String(input).includes('/_cluster/health')) {
      return jsonResponse(200, esHealth);
    }
    const answer = kibanaAnswers[Math.min(kibanaCalls, kibanaAnswers.length - 1)];
    kibanaCalls++;
    return answer();
  });
};

describe('stack health', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('getUnhealthyKibanaServices', () => {
    it('names nothing when every service is available', () => {
      expect(getUnhealthyKibanaServices(healthyKibana.status)).toEqual([]);
    });

    it('names each core service and plugin that is not available', () => {
      expect(getUnhealthyKibanaServices(migratingKibana.status)).toEqual([
        "Kibana core service 'savedObjects' is unavailable (Waiting for SavedObjects migrations)",
        "Kibana plugin 'taskManager' is degraded (Task Manager is unhealthy)",
      ]);
    });

    it('falls back to the overall status when no single service explains it', () => {
      expect(
        getUnhealthyKibanaServices({ overall: { level: 'critical', summary: 'broken' } })
      ).toEqual(['Kibana is critical (broken)']);
    });
  });

  describe('readKibanaHealth', () => {
    it('is healthy when the overall status is available', async () => {
      const fetchMock = mockStack([() => jsonResponse(200, healthyKibana)]);

      await expect(readKibanaHealth(testConfig)).resolves.toEqual({
        reachable: true,
        healthy: true,
        problems: [],
        version: '9.7.0',
      });
      expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:5620/api/status');
    });

    it('reads the services from the 503 answer of a Kibana that is still migrating', async () => {
      mockStack([() => jsonResponse(503, migratingKibana)]);

      const health = await readKibanaHealth(testConfig);

      expect(health.reachable).toBe(true);
      expect(health.healthy).toBe(false);
      expect(health.problems).toHaveLength(2);
    });

    it('reports a Kibana that does not answer as not reachable', async () => {
      jest.spyOn(global, 'fetch').mockRejectedValue(new Error('connect ECONNREFUSED'));

      const health = await readKibanaHealth(testConfig);

      expect(health).toMatchObject({ reachable: false, healthy: false });
      expect(health.problems[0]).toMatch(/does not answer.*ECONNREFUSED/);
    });
  });

  describe('readElasticsearchHealth', () => {
    it.each(['green', 'yellow'])('accepts a %s cluster', async (status) => {
      mockStack([], { status });

      await expect(readElasticsearchHealth(testConfig)).resolves.toEqual({
        healthy: true,
        problems: [],
      });
    });

    it('rejects a red cluster and says how many shards are unassigned', async () => {
      mockStack([], { status: 'red', unassigned_shards: 3 });

      await expect(readElasticsearchHealth(testConfig)).resolves.toEqual({
        healthy: false,
        problems: ['Elasticsearch cluster health is red with 3 unassigned shard(s)'],
      });
    });
  });

  describe('waitForHealthyStack', () => {
    it('waits until Kibana is available and returns the version from that same answer', async () => {
      const fetchMock = mockStack([
        () => jsonResponse(503, migratingKibana),
        () => jsonResponse(200, healthyKibana),
      ]);

      const health = await waitForHealthyStack({ testConfig, timeoutMs: 5000, intervalMs: 1 });

      expect(health).toEqual({ healthy: true, problems: [], kibanaVersion: '9.7.0' });
      expect(fetchMock).toHaveBeenCalledTimes(4);
    });

    it('returns what is unhealthy when the time is up', async () => {
      mockStack([() => jsonResponse(503, migratingKibana)]);

      const health = await waitForHealthyStack({ testConfig, timeoutMs: 20, intervalMs: 1 });

      expect(health.healthy).toBe(false);
      expect(health.problems).toEqual([
        "Kibana core service 'savedObjects' is unavailable (Waiting for SavedObjects migrations)",
        "Kibana plugin 'taskManager' is degraded (Task Manager is unhealthy)",
      ]);
    });

    it('is not healthy with a red cluster even when Kibana is available', async () => {
      mockStack([() => jsonResponse(200, healthyKibana)], { status: 'red' });

      const health = await waitForHealthyStack({ testConfig, timeoutMs: 20, intervalMs: 1 });

      expect(health).toEqual({
        healthy: false,
        problems: ['Elasticsearch cluster health is red'],
        kibanaVersion: '9.7.0',
      });
    });
  });
});
