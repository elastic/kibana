/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import type {
  ListPolicyExecutionHistoryRequest,
  listRuleExecutionsRequestSchema,
} from '@kbn/alerting-v2-schemas';
import {
  SERIES_API_PATH,
  EPISODES_API_PATH,
  ACTION_POLICY_API_PATH,
  RULE_API_PATH,
  EXECUTION_HISTORY_API_PATH,
  RULE_EXECUTIONS_API_PATH,
  RULE_TEMPLATE_API_PATH,
  INTERNAL_EXTERNAL_SOURCE_API_PATH,
  INTERNAL_EXTERNAL_SOURCE_TYPES_API_PATH,
} from './constants';

const toQueryString = (query: Record<string, string | number | string[] | undefined>): string => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      value.forEach((item) => params.append(key, String(item)));
    } else {
      params.set(key, String(value));
    }
  }
  return params.toString();
};

type ListRuleExecutionsQueryInput = z.input<typeof listRuleExecutionsRequestSchema>;

export const getRuleUrl = (id: string) => `${RULE_API_PATH}/${encodeURIComponent(id)}`;
export const getEnableRuleUrl = (id: string) => `${getRuleUrl(id)}/_enable`;
export const getDisableRuleUrl = (id: string) => `${getRuleUrl(id)}/_disable`;

export const getActionPolicyUrl = (id: string) =>
  `${ACTION_POLICY_API_PATH}/${encodeURIComponent(id)}`;

export const getEnableActionPolicyUrl = (id: string) => `${getActionPolicyUrl(id)}/_enable`;

export const getDisableActionPolicyUrl = (id: string) => `${getActionPolicyUrl(id)}/_disable`;

export const getSnoozeActionPolicyUrl = (id: string) => `${getActionPolicyUrl(id)}/_snooze`;

export const getUnsnoozeActionPolicyUrl = (id: string) => `${getActionPolicyUrl(id)}/_unsnooze`;

export const getUpdateActionPolicyApiKeyUrl = (id: string) =>
  `${getActionPolicyUrl(id)}/_update_api_key`;

export const getBulkDeleteActionPoliciesUrl = () => `${ACTION_POLICY_API_PATH}/_bulk_delete`;

export const getBulkEnableActionPoliciesUrl = () => `${ACTION_POLICY_API_PATH}/_bulk_enable`;

export const getBulkDisableActionPoliciesUrl = () => `${ACTION_POLICY_API_PATH}/_bulk_disable`;

export const getBulkSnoozeActionPoliciesUrl = () => `${ACTION_POLICY_API_PATH}/_bulk_snooze`;

export const getBulkUnsnoozeActionPoliciesUrl = () => `${ACTION_POLICY_API_PATH}/_bulk_unsnooze`;

export const getBulkUpdateApiKeyActionPoliciesUrl = () =>
  `${ACTION_POLICY_API_PATH}/_bulk_update_api_key`;

export const getBulkRulesUrl = () => `${RULE_API_PATH}/_bulk_get`;

export const getRunRuleUrl = (id: string) => `${getRuleUrl(id)}/_run`;

export const getListActionPoliciesUrl = (
  query?: Record<string, string | number | string[]>
): string => {
  if (!query) return ACTION_POLICY_API_PATH;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) {
      value.forEach((v) => params.append(key, String(v)));
    } else {
      params.set(key, String(value));
    }
  }
  return `${ACTION_POLICY_API_PATH}?${params.toString()}`;
};

export const getRuleTemplateUrl = (id: string) =>
  `${RULE_TEMPLATE_API_PATH}/${encodeURIComponent(id)}`;

export const getInstallRuleTemplateUrl = (id: string) => `${getRuleTemplateUrl(id)}/_install`;

export const getFindRuleTemplatesUrl = (
  query?: Record<string, string | number | string[] | undefined>
): string => {
  const qs = query ? toQueryString(query) : '';
  return qs ? `${RULE_TEMPLATE_API_PATH}?${qs}` : RULE_TEMPLATE_API_PATH;
};

export const getRuleTemplateTagsUrl = (search?: string): string => {
  const path = `${RULE_TEMPLATE_API_PATH}/tags`;
  return search === undefined ? path : `${path}?${toQueryString({ search })}`;
};

const getSeriesActionUrl = (seriesId: string, suffix: string) =>
  `${SERIES_API_PATH}/${encodeURIComponent(seriesId)}/${suffix}`;

export const getSnoozeSeriesActionUrl = (seriesId: string) =>
  getSeriesActionUrl(seriesId, '_snooze');
export const getUnsnoozeSeriesActionUrl = (seriesId: string) =>
  getSeriesActionUrl(seriesId, '_unsnooze');

export const BULK_SNOOZE_SERIES_ACTION_URL = `${SERIES_API_PATH}/_bulk_snooze`;
export const BULK_UNSNOOZE_SERIES_ACTION_URL = `${SERIES_API_PATH}/_bulk_unsnooze`;

const getEpisodeActionUrl = (episodeId: string, suffix: string) =>
  `${EPISODES_API_PATH}/${encodeURIComponent(episodeId)}/${suffix}`;

export const getTagEpisodeActionUrl = (episodeId: string) => getEpisodeActionUrl(episodeId, '_tag');
export const getAckEpisodeActionUrl = (episodeId: string) => getEpisodeActionUrl(episodeId, '_ack');
export const getUnackEpisodeActionUrl = (episodeId: string) =>
  getEpisodeActionUrl(episodeId, '_unack');
export const getAssignEpisodeActionUrl = (episodeId: string) =>
  getEpisodeActionUrl(episodeId, '_assign');
export const getActivateEpisodeActionUrl = (episodeId: string) =>
  getEpisodeActionUrl(episodeId, '_activate');
export const getDeactivateEpisodeActionUrl = (episodeId: string) =>
  getEpisodeActionUrl(episodeId, '_deactivate');

export const BULK_TAG_EPISODE_ACTION_URL = `${EPISODES_API_PATH}/_bulk_tag`;
export const BULK_ACK_EPISODE_ACTION_URL = `${EPISODES_API_PATH}/_bulk_ack`;
export const BULK_UNACK_EPISODE_ACTION_URL = `${EPISODES_API_PATH}/_bulk_unack`;
export const BULK_ASSIGN_EPISODE_ACTION_URL = `${EPISODES_API_PATH}/_bulk_assign`;
export const BULK_ACTIVATE_EPISODE_ACTION_URL = `${EPISODES_API_PATH}/_bulk_activate`;
export const BULK_DEACTIVATE_EPISODE_ACTION_URL = `${EPISODES_API_PATH}/_bulk_deactivate`;

export const getListExecutionHistoryUrl = (
  query?: Partial<ListPolicyExecutionHistoryRequest>
): string => {
  if (!query) return EXECUTION_HISTORY_API_PATH;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      value.forEach((v) => params.append(key, String(v)));
    } else {
      params.set(key, String(value));
    }
  }
  return `${EXECUTION_HISTORY_API_PATH}?${params.toString()}`;
};

export const listRuleExecutionsUrl = (query?: ListRuleExecutionsQueryInput): string => {
  if (!query) return RULE_EXECUTIONS_API_PATH;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      value.forEach((v) => params.append(key, String(v)));
    } else {
      params.set(key, String(value));
    }
  }
  return `${RULE_EXECUTIONS_API_PATH}?${params.toString()}`;
};

const withSpace = (path: string, spaceId?: string): string =>
  spaceId ? `/s/${encodeURIComponent(spaceId)}${path}` : path;

export const getExternalSourceUrl = (id: string, spaceId?: string) =>
  withSpace(`${INTERNAL_EXTERNAL_SOURCE_API_PATH}/${encodeURIComponent(id)}`, spaceId);

export const getListExternalSourcesUrl = (
  query?: Record<string, string | number | undefined>,
  spaceId?: string
): string => {
  const qs = query ? toQueryString(query) : '';
  return withSpace(
    qs ? `${INTERNAL_EXTERNAL_SOURCE_API_PATH}?${qs}` : INTERNAL_EXTERNAL_SOURCE_API_PATH,
    spaceId
  );
};

export const getListExternalSourceTypesUrl = (spaceId?: string): string =>
  withSpace(INTERNAL_EXTERNAL_SOURCE_TYPES_API_PATH, spaceId);

export const getConnectorUrl = (id: string, spaceId?: string): string =>
  withSpace(`/api/actions/connector/${encodeURIComponent(id)}`, spaceId);

export const getConnectorsUrl = (): string => '/api/actions/connectors';

export const getRotateEventTokenUrl = (connectorId: string, spaceId?: string): string =>
  withSpace(
    `/internal/actions/connector/${encodeURIComponent(connectorId)}/_rotate_event_token`,
    spaceId
  );

/** The public inbound events hub a vendor webhook posts to. */
export const getInboundEventsUrl = (
  connectorTypeId: string,
  connectorId: string,
  spaceId?: string
): string =>
  withSpace(
    `/api/actions/events/${encodeURIComponent(connectorTypeId)}/${encodeURIComponent(connectorId)}`,
    spaceId
  );
