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
    return { state: 'enabled' };
  }
  // An incomplete search cannot prove that there are no logs.
  if (timedOut || shards.failed) {
    throw new Error('Incomplete query logs search');
  }

  // Logs could have been shipped from another cluster, so read access is enough when
  // any exist. Monitor is only needed to read this cluster's setting when none do.
  if (!hasMonitorPrivilege) {
    return { state: 'noAccess', missingPrivilege: 'monitor' };
  }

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

  if (enabled === 'true') {
    return { state: 'waiting' };
  }
  if (enabled === 'false') {
    return { state: 'notEnabled' };
  }

  throw new Error('Query log setting is missing or invalid');
};
