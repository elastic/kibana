/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { hflRequest } from './client';
import {
  AddThreatCommentInputSchema,
  ListAlertsInputSchema,
  ListThreatsInputSchema,
  UpdateThreatStatusInputSchema,
} from './types';
import type {
  AddThreatCommentInput,
  ListAlertsInput,
  ListThreatsInput,
  UpdateThreatStatusInput,
} from './types';

const THREAT_PATH = '/alert/alert/Threat/';

// Query parameter names of the manager.
const ALERT_TIME_FROM = 'alert_time__gte';
const ALERT_TIME_TO = 'alert_time__lte';
const CREATED_AFTER = 'creation_date__gte';
const UPDATED_AFTER = 'last_update__gte';

export const detectionActions: ConnectorSpec['actions'] = {
  listAlerts: {
    isTool: true,
    scope: 'read',
    description:
      'List alerts, newest first. Returns one page: count, next and results. For the next page, increase offset by limit, until next is null. There is no filter by endpoint: in each alert, agent.agentid is the endpoint ID. To look for the alerts of an endpoint, set from and to, and read every page before you say that it has none. threatId gives the alerts of one threat.',
    input: ListAlertsInputSchema,
    handler: async (ctx, input: ListAlertsInput) =>
      hflRequest(ctx, {
        method: 'GET',
        path: '/alert/alert/Alert/',
        params: {
          status: input.statuses?.join(','),
          level: input.severities?.join(','),
          alert_type: input.types?.join(','),
          [ALERT_TIME_FROM]: input.from,
          [ALERT_TIME_TO]: input.to,
          threat_key: input.threatId,
          ordering: '-alert_time',
          limit: input.limit,
          offset: input.offset,
        },
      }),
  },

  listThreats: {
    isTool: true,
    scope: 'read',
    description:
      'List threats, most recently created first. Returns count, next and results. For the endpoints a threat touches, call searchEndpoints with its ID as threatId. For the next page, increase offset by limit, until next is null.',
    input: ListThreatsInputSchema,
    handler: async (ctx, input: ListThreatsInput) =>
      hflRequest(ctx, {
        method: 'GET',
        path: THREAT_PATH,
        params: {
          status: input.statuses?.join(','),
          level: input.severities?.join(','),
          [CREATED_AFTER]: input.createdAfter,
          [UPDATED_AFTER]: input.updatedAfter,
          ordering: '-creation_date',
          limit: input.limit,
          offset: input.offset,
        },
      }),
  },

  updateThreatStatus: {
    isTool: true,
    scope: 'destroy',
    description:
      'Set the status of one or more threats. Returns the answer of the HarfangLab manager. Call it only when the user or your instructions ask for it. The new status replaces the previous one of each threat. With updateAlerts true (default false), all alerts of these threats also get the new status, and their own statuses are lost: no action sets the status of a single alert. Ask the user before you set updateAlerts to true.',
    input: UpdateThreatStatusInputSchema,
    handler: async (ctx, input: UpdateThreatStatusInput) =>
      hflRequest(ctx, {
        method: 'PATCH',
        path: `${THREAT_PATH}status/`,
        data: {
          threat_ids: input.threatIds,
          new_status: input.status,
          tag_security_events: input.updateAlerts,
          // The threats are named one by one, not selected by a query.
          update_by_query: false,
        },
      }),
  },

  addThreatComment: {
    isTool: true,
    scope: 'write',
    description:
      'Add a comment to one threat. Returns the answer of the HarfangLab manager. After a timeout or a status of 500 or more, do not send it again, even if the error message says to retry: the comment may have been added. Ask the user to look at the threat in HarfangLab first.',
    input: AddThreatCommentInputSchema,
    handler: async (ctx, input: AddThreatCommentInput) =>
      hflRequest(ctx, {
        method: 'POST',
        path: `${THREAT_PATH}${input.threatId}/comment/`,
        data: { comment: input.comment },
      }),
  },
};
