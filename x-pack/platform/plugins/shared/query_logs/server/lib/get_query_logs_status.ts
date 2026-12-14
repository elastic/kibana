/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { QueryLogsStatusResponse } from '../../common/types';
import { QUERY_LOGS_INDEX, QUERY_LOGS_SETTING, QUERY_LOGS_SETTING_FILTER_PATH } from '../constants';

export const getQueryLogsStatus = async (
  esClient: ElasticsearchClient
): Promise<QueryLogsStatusResponse> => {
  const privileges = await esClient.security.hasPrivileges({
    cluster: ['monitor'],
    index: [{ names: [QUERY_LOGS_INDEX], privileges: ['read'] }],
  });
  const hasReadPrivilege = privileges.index[QUERY_LOGS_INDEX]?.read ?? false;
  const hasMonitorPrivilege = privileges.cluster.monitor ?? false;

  if (!hasReadPrivilege) {
    return { state: 'noAccess', missingPrivilege: 'read' };
  }

  const { hits } = await esClient.search({
    index: QUERY_LOGS_INDEX,
    size: 0,
    track_total_hits: 1,
    allow_no_indices: true,
    ignore_unavailable: true,
  });
  const total = hits.total;
  const hitCount = typeof total === 'number' ? total : (total?.value ?? 0);
  if (hitCount > 0) {
    return { state: 'enabled' };
  }

  // Logs could have been shipped from another cluster, so read access is enough when
  // any exist. Monitor is only needed to read this cluster's setting when none do.
  if (!hasMonitorPrivilege) {
    return { state: 'noAccess', missingPrivilege: 'monitor' };
  }

  const settings = await esClient.cluster.getSettings({
    flat_settings: true,
    include_defaults: true,
    filter_path: QUERY_LOGS_SETTING_FILTER_PATH,
  });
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
