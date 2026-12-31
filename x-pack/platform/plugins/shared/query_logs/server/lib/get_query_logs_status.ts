/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { QueryLogsStatusResponse } from '../../common/types';
import {
  QUERY_LOGS_INDEX,
  QUERY_LOGS_OPAQUE_ID,
  QUERY_LOGS_SELF_SEARCH,
  QUERY_LOGS_SETTING,
  QUERY_LOGS_SETTING_FILTER_PATH,
} from '../constants';

const readQueryLogEnabled = async (
  esClient: ElasticsearchClient,
  signal: AbortSignal
): Promise<'true' | 'false' | undefined> => {
  const settings = await esClient.cluster.getSettings(
    {
      flat_settings: true,
      include_defaults: true,
      filter_path: QUERY_LOGS_SETTING_FILTER_PATH,
    },
    { signal }
  );
  const enabled =
    settings.transient?.[QUERY_LOGS_SETTING] ??
    settings.persistent?.[QUERY_LOGS_SETTING] ??
    settings.defaults?.[QUERY_LOGS_SETTING];
  return enabled === 'true' || enabled === 'false' ? enabled : undefined;
};

const loggingOffStatus = async (
  esClient: ElasticsearchClient,
  signal: AbortSignal
): Promise<QueryLogsStatusResponse> => {
  try {
    if ((await readQueryLogEnabled(esClient, signal)) !== 'false') {
      return { state: 'enabled' };
    }
    const { cluster_uuid: clusterUuid } = await esClient.info(
      { filter_path: 'cluster_uuid' },
      { signal }
    );
    return clusterUuid
      ? { state: 'enabled', loggingEnabled: false, clusterUuid }
      : { state: 'enabled' };
  } catch (error) {
    if (signal.aborted) throw error;
    return { state: 'enabled' };
  }
};

export const getQueryLogsStatus = async (
  esClient: ElasticsearchClient,
  signal: AbortSignal
): Promise<QueryLogsStatusResponse> => {
  const privileges = await esClient.security.hasPrivileges(
    {
      cluster: ['monitor'],
      index: [{ names: [QUERY_LOGS_INDEX], privileges: ['read'] }],
    },
    { signal }
  );
  const hasReadPrivilege = privileges.index[QUERY_LOGS_INDEX]?.read ?? false;
  const hasMonitorPrivilege = privileges.cluster.monitor ?? false;

  if (!hasReadPrivilege) {
    return { state: 'noAccess', missingPrivilege: 'read' };
  }

  const {
    hits,
    timed_out: timedOut,
    _shards: shards,
  } = await esClient.search(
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
  const total = hits.total;
  const hitCount = typeof total === 'number' ? total : (total?.value ?? 0);
  if (hitCount > 0) {
    // Older logs still belong on the page. The setting only decides the warning,
    // so a missing privilege or a failed read leaves the page unchanged.
    return hasMonitorPrivilege ? loggingOffStatus(esClient, signal) : { state: 'enabled' };
  }
  // An incomplete search cannot prove that there are no logs.
  if (timedOut || shards.failed) {
    throw new Error('Incomplete query logs search');
  }

  // Logs could have been shipped from another cluster, so read access is enough when
  // any exist. Monitor is required to read this cluster's setting when none do.
  if (!hasMonitorPrivilege) {
    return { state: 'noAccess', missingPrivilege: 'monitor' };
  }

  const enabled = await readQueryLogEnabled(esClient, signal);
  if (enabled === 'true') {
    return { state: 'waiting' };
  }
  if (enabled === 'false') {
    return { state: 'notEnabled' };
  }

  throw new Error('Query log setting is missing or invalid');
};
