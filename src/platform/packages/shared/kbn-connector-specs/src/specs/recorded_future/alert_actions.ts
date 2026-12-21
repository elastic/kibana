/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { ALERT_GET_DEFAULT_FIELDS, ALERT_SEARCH_DEFAULT_FIELDS, API_ORIGIN } from './constants';
import type {
  GetAlertInput,
  SearchAlertRulesInput,
  SearchAlertsInput,
  UpdateAlertStatusInput,
} from './alert_types';
import {
  GetAlertInputSchema,
  SearchAlertRulesInputSchema,
  SearchAlertsInputSchema,
  UpdateAlertStatusInputSchema,
} from './alert_types';

interface AlertUpdateError {
  id: string;
  reason: string;
  statusCode: number;
}

interface AlertUpdateResponse {
  success?: Array<{ id: string }>;
  error?: AlertUpdateError[];
}

export const alertActions: ConnectorSpec['actions'] = {
  searchAlerts: {
    isTool: true,
    scope: 'read',
    description:
      'Search classic Recorded Future alerts by alert rule id, review status, assignee, triggered time window or free text. ' +
      'Returns one page of alert summaries (id, title, type, review, rule, url, log) in data with counts.returned and counts.total; ' +
      'open one alert with getAlert. For the next page pass from as the previous from (or 0) plus limit. ' +
      'The search reaches the first 1000 alerts only. Resolve a rule name to its id with searchAlertRules first.',
    input: SearchAlertsInputSchema,
    handler: async (ctx, input: SearchAlertsInput) => {
      const { data } = await ctx.client.get(`${API_ORIGIN}/alert/v3`, {
        params: { ...input, fields: input.fields ?? ALERT_SEARCH_DEFAULT_FIELDS },
      });
      return data;
    },
  },

  getAlert: {
    isTool: true,
    scope: 'read',
    description:
      'Fetch one classic Recorded Future alert by id with its alert rule, review status, triggered time and enriched entities. ' +
      'The matched entities (hits) and the evidence (triggered_by) are returned only when named in fields, because they can be very large. ' +
      'Use an id returned by searchAlerts.',
    input: GetAlertInputSchema,
    handler: async (ctx, input: GetAlertInput) => {
      const { alertId, fields = ALERT_GET_DEFAULT_FIELDS } = input;
      const { data } = await ctx.client.get(
        `${API_ORIGIN}/alert/v3/${encodeURIComponent(alertId)}`,
        { params: { fields } }
      );
      return data;
    },
  },

  searchAlertRules: {
    isTool: true,
    scope: 'read',
    description:
      'Find Recorded Future alert rules by text in their name and return their ids and titles (data.results), so searchAlerts can filter by rule id.',
    input: SearchAlertRulesInputSchema,
    handler: async (ctx, input: SearchAlertRulesInput) => {
      const { data } = await ctx.client.get(`${API_ORIGIN}/alert/v2/rule`, { params: input });
      return data;
    },
  },

  updateAlertStatus: {
    isTool: true,
    scope: 'destroy',
    description:
      'Set the review status, assignee or note of one or more classic Recorded Future alerts in one request. ' +
      'Returns success with the updated alerts. Fails when any alert could not be updated, naming each failed alert with its reason; ' +
      'the alerts that were updated stay updated. Confirm the change with getAlert.',
    input: UpdateAlertStatusInputSchema,
    handler: async (ctx, input: UpdateAlertStatusInput) => {
      const { data } = await ctx.client.post<AlertUpdateResponse>(
        `${API_ORIGIN}/alert/v2/update`,
        input.alerts
      );
      const failed = data.error ?? [];
      if (failed.length > 0) {
        const reasons = failed
          .map(({ id, reason, statusCode }) => `${id}: ${reason} (${statusCode})`)
          .join('; ');
        const updated = (data.success ?? []).map(({ id }) => id);
        throw new Error(
          `updateAlertStatus could not update ${failed.length} alert(s): ${reasons}. Updated: ${
            updated.length > 0 ? updated.join(', ') : 'none'
          }.`
        );
      }
      return data;
    },
  },
};
