/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryClient } from '@kbn/react-query';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { CopyValueConverters } from '@kbn/unified-data-table';
import type { AlertEpisodeStatus, FindRulesResponse } from '@kbn/alerting-v2-schemas';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import { getUserDisplayName } from '@kbn/user-profile-components';
import type { AlertEpisode } from '../../queries/episodes_query';
import { getConnectorSource, getEpisodeSourceLabel } from '../../source_labels';
import type { EpisodeDataSource } from '../../types/episode_data_source';
import {
  formatAlertDuration,
  getAlertGroupingCopyValues,
  getAlertRuleCopyValue,
} from '../episodes_table_cell_renderers';
import type { SeverityRegistryMap } from '../severity/severity_registry';
import { getEpisodeStatusBadgeLabel } from '../status/status_badge';
import * as i18n from '../translations';
import { getUserProfileQueryKey } from '../user_profile_display';

type Rule = FindRulesResponse['items'][number];

export interface CreateAlertsTableValueConvertersParams {
  rulesCache: Record<string, Rule>;
  severityRegistryMap: SeverityRegistryMap;
  alertSources?: ReadonlyArray<Pick<EpisodeDataSource, 'id' | 'label'>>;
  queryClient: QueryClient;
  sourceDataViewsByRule?: Map<string, DataView>;
}

export const createAlertsTableValueConverters = ({
  rulesCache,
  severityRegistryMap,
  alertSources,
  queryClient,
  sourceDataViewsByRule,
}: CreateAlertsTableValueConvertersParams): CopyValueConverters => ({
  'episode.status': ({ row, columnId }) => {
    const status = row.flattened[columnId] as AlertEpisodeStatus | null | undefined;
    return status == null ? undefined : getEpisodeStatusBadgeLabel(status);
  },
  alerting_source: ({ row }) => {
    const connectorSource = getConnectorSource((row.flattened as unknown as AlertEpisode).source);
    if (connectorSource) {
      return connectorSource;
    }
    return getEpisodeSourceLabel(row.flattened.source_id as string | undefined, alertSources);
  },
  suppressed: ({ row }) => {
    const ids = row.flattened.maintenance_window_ids;
    return Array.isArray(ids) && ids.length > 0 ? i18n.SUPPRESSED_BY_MAINTENANCE_WINDOW : undefined;
  },
  duration: ({ row, columnId, dataView }) => formatAlertDuration(row, columnId, dataView),
  reason: ({ row }) => {
    const reason = row.flattened.reason;
    return typeof reason === 'string' && reason.length > 0 ? reason : undefined;
  },
  severity: ({ row }) => {
    const severity = row.flattened.severity as string | null | undefined;
    return severity == null ? undefined : severityRegistryMap.get(severity.toLowerCase())?.label;
  },
  tags: ({ row }) => {
    const tags = row.flattened.last_tags as string[] | undefined;
    return Array.isArray(tags) && tags.length > 0 ? tags : undefined;
  },
  rule_tags: ({ row }) => {
    const ruleId = row.flattened['rule.id'] as string | undefined;
    const rule = ruleId && Object.hasOwn(rulesCache, ruleId) ? rulesCache[ruleId] : undefined;
    const tags = rule?.metadata.tags;
    return Array.isArray(tags) && tags.length > 0 ? tags : undefined;
  },
  'rule.id': ({ row, columnId }) => getAlertRuleCopyValue(row, columnId, rulesCache),
  grouping: ({ row }) => getAlertGroupingCopyValues(row, rulesCache, sourceDataViewsByRule),
  assignees: ({ row }) => {
    const assigneeUid = row.flattened.last_assignee_uid as string | undefined;
    if (!assigneeUid) {
      return undefined;
    }
    const profiles = queryClient.getQueryData<UserProfileWithAvatar[]>(
      getUserProfileQueryKey(assigneeUid)
    );
    const profile = profiles?.[0];
    return (profile?.user && getUserDisplayName(profile.user)) || assigneeUid;
  },
});
