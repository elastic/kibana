/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import {
  QUERY_LOGS_INDEX,
  QUERY_LOGS_OPAQUE_ID,
  QUERY_LOGS_SELF_SEARCH,
  QUERY_LOGS_SETTING,
  QUERY_LOGS_SETTING_FILTER_PATH,
} from '../constants';
import { getQueryLogsStatus } from './get_query_logs_status';

const createClient = () => {
  const esClient = elasticsearchServiceMock.createScopedClusterClient().asCurrentUser;

  esClient.security.hasPrivileges.mockResolvedValue({
    username: 'user',
    has_all_requested: true,
    cluster: { monitor: true },
    index: { [QUERY_LOGS_INDEX]: { read: true } },
    application: {},
  });
  esClient.search.mockResolvedValue({
    took: 0,
    timed_out: false,
    _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
    hits: { hits: [], total: { value: 0, relation: 'eq' } },
  });
  esClient.cluster.getSettings.mockResolvedValue({
    transient: {},
    persistent: {},
    defaults: { [QUERY_LOGS_SETTING]: 'false' },
  });
  esClient.info.mockResolvedValue({
    cluster_uuid: 'local-cluster',
  } as Awaited<ReturnType<typeof esClient.info>>);

  return esClient;
};

describe('getQueryLogsStatus', () => {
  const { signal } = new AbortController();

  it('returns no access and skips the search when read is missing', async () => {
    const esClient = createClient();
    esClient.security.hasPrivileges.mockResolvedValue({
      username: 'user',
      has_all_requested: false,
      cluster: { monitor: true },
      index: { [QUERY_LOGS_INDEX]: { read: false } },
      application: {},
    });

    await expect(getQueryLogsStatus(esClient, signal)).resolves.toEqual({
      state: 'noAccess',
      missingPrivilege: 'read',
    });
    expect(esClient.security.hasPrivileges).toHaveBeenCalledWith(
      {
        cluster: ['monitor'],
        index: [{ names: [QUERY_LOGS_INDEX], privileges: ['read'] }],
      },
      { signal }
    );
    expect(esClient.search).not.toHaveBeenCalled();
    expect(esClient.cluster.getSettings).not.toHaveBeenCalled();
  });

  it('returns enabled when logs exist without reading the setting', async () => {
    const esClient = createClient();
    esClient.security.hasPrivileges.mockResolvedValue({
      username: 'user',
      has_all_requested: false,
      cluster: { monitor: false },
      index: { [QUERY_LOGS_INDEX]: { read: true } },
      application: {},
    });
    esClient.search.mockResolvedValue({
      took: 0,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { hits: [], total: { value: 1, relation: 'eq' } },
    });

    await expect(getQueryLogsStatus(esClient, signal)).resolves.toEqual({ state: 'enabled' });
    expect(esClient.search).toHaveBeenCalledWith(
      {
        index: QUERY_LOGS_INDEX,
        size: 0,
        track_total_hits: 1,
        query: { bool: { must_not: [QUERY_LOGS_SELF_SEARCH] } },
        allow_no_indices: true,
        ignore_unavailable: true,
      },
      { signal, opaqueId: QUERY_LOGS_OPAQUE_ID }
    );
    expect(esClient.cluster.getSettings).not.toHaveBeenCalled();
  });

  it('returns enabled when the total hit count is a number', async () => {
    const esClient = createClient();
    esClient.security.hasPrivileges.mockResolvedValue({
      username: 'user',
      has_all_requested: false,
      cluster: { monitor: false },
      index: { [QUERY_LOGS_INDEX]: { read: true } },
      application: {},
    });
    esClient.search.mockResolvedValue({
      took: 0,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { hits: [], total: 1 },
    });

    await expect(getQueryLogsStatus(esClient, signal)).resolves.toEqual({ state: 'enabled' });
    expect(esClient.cluster.getSettings).not.toHaveBeenCalled();
  });

  it('reports this cluster when logs exist and logging is off', async () => {
    const esClient = createClient();
    esClient.search.mockResolvedValue({
      took: 0,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { hits: [], total: { value: 1, relation: 'eq' } },
    });

    await expect(getQueryLogsStatus(esClient, signal)).resolves.toEqual({
      state: 'enabled',
      loggingEnabled: false,
      clusterUuid: 'local-cluster',
    });
    expect(esClient.info).toHaveBeenCalledWith({ filter_path: 'cluster_uuid' }, { signal });
  });

  it('omits the logging warning when logs exist and logging is on', async () => {
    const esClient = createClient();
    esClient.search.mockResolvedValue({
      took: 0,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { hits: [], total: { value: 1, relation: 'eq' } },
    });
    esClient.cluster.getSettings.mockResolvedValue({
      transient: {},
      persistent: { [QUERY_LOGS_SETTING]: 'true' },
      defaults: { [QUERY_LOGS_SETTING]: 'false' },
    });

    await expect(getQueryLogsStatus(esClient, signal)).resolves.toEqual({ state: 'enabled' });
    expect(esClient.info).not.toHaveBeenCalled();
  });

  it.each([
    ['the setting cannot be read', 'getSettings'],
    ['the cluster id cannot be read', 'info'],
  ] as const)('keeps the page available when logs exist and %s', async (_label, method) => {
    const esClient = createClient();
    esClient.search.mockResolvedValue({
      took: 0,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { hits: [], total: { value: 1, relation: 'eq' } },
    });
    const failing = method === 'getSettings' ? esClient.cluster.getSettings : esClient.info;
    failing.mockRejectedValue(new Error('forbidden'));

    await expect(getQueryLogsStatus(esClient, signal)).resolves.toEqual({ state: 'enabled' });
  });

  it.each([{ timed_out: true }, { _shards: { total: 2, successful: 1, skipped: 0, failed: 1 } }])(
    'does not report missing logs after an incomplete search %j',
    async (incomplete) => {
      const esClient = createClient();
      esClient.search.mockResolvedValue({
        took: 0,
        timed_out: false,
        _shards: { total: 2, successful: 2, skipped: 0, failed: 0 },
        hits: { hits: [], total: { value: 0, relation: 'eq' } },
        ...incomplete,
      });

      await expect(getQueryLogsStatus(esClient, signal)).rejects.toThrow('Incomplete');
      expect(esClient.cluster.getSettings).not.toHaveBeenCalled();
    }
  );

  it('returns no access when no logs exist and monitor is missing', async () => {
    const esClient = createClient();
    esClient.security.hasPrivileges.mockResolvedValue({
      username: 'user',
      has_all_requested: false,
      cluster: { monitor: false },
      index: { [QUERY_LOGS_INDEX]: { read: true } },
      application: {},
    });

    await expect(getQueryLogsStatus(esClient, signal)).resolves.toEqual({
      state: 'noAccess',
      missingPrivilege: 'monitor',
    });
    expect(esClient.cluster.getSettings).not.toHaveBeenCalled();
  });

  it('returns waiting when no logs exist and the default setting is true', async () => {
    const esClient = createClient();
    esClient.cluster.getSettings.mockResolvedValue({
      transient: {},
      persistent: {},
      defaults: { [QUERY_LOGS_SETTING]: 'true' },
    });

    await expect(getQueryLogsStatus(esClient, signal)).resolves.toEqual({ state: 'waiting' });
    expect(esClient.cluster.getSettings).toHaveBeenCalledWith(
      {
        flat_settings: true,
        include_defaults: true,
        filter_path: QUERY_LOGS_SETTING_FILTER_PATH,
      },
      { signal }
    );
  });

  it('returns not enabled when no logs exist and the setting is false', async () => {
    const esClient = createClient();

    await expect(getQueryLogsStatus(esClient, signal)).resolves.toEqual({ state: 'notEnabled' });
  });

  it('uses the transient setting before the persistent setting', async () => {
    const esClient = createClient();
    esClient.cluster.getSettings.mockResolvedValue({
      transient: { [QUERY_LOGS_SETTING]: 'false' },
      persistent: { [QUERY_LOGS_SETTING]: 'true' },
      defaults: { [QUERY_LOGS_SETTING]: 'true' },
    });

    await expect(getQueryLogsStatus(esClient, signal)).resolves.toEqual({ state: 'notEnabled' });
  });

  it('uses the persistent setting before the default', async () => {
    const esClient = createClient();
    esClient.cluster.getSettings.mockResolvedValue({
      transient: {},
      persistent: { [QUERY_LOGS_SETTING]: 'true' },
      defaults: { [QUERY_LOGS_SETTING]: 'false' },
    });

    await expect(getQueryLogsStatus(esClient, signal)).resolves.toEqual({ state: 'waiting' });
  });

  it('throws when the setting is missing', async () => {
    const esClient = createClient();
    esClient.cluster.getSettings.mockResolvedValue({
      transient: {},
      persistent: {},
      defaults: {},
    });

    await expect(getQueryLogsStatus(esClient, signal)).rejects.toThrow(
      'Query log setting is missing or invalid'
    );
  });

  it('throws when the setting is invalid', async () => {
    const esClient = createClient();
    esClient.cluster.getSettings.mockResolvedValue({
      transient: { [QUERY_LOGS_SETTING]: 'yes' },
      persistent: {},
      defaults: { [QUERY_LOGS_SETTING]: 'false' },
    });

    await expect(getQueryLogsStatus(esClient, signal)).rejects.toThrow(
      'Query log setting is missing or invalid'
    );
  });
});
