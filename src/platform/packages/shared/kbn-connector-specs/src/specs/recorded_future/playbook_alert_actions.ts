/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { API_ORIGIN, PLAYBOOK_ALERT_DETAIL_ROUTES } from './constants';
import type {
  GetPlaybookAlertInput,
  SearchPlaybookAlertsInput,
  UpdatePlaybookAlertInput,
} from './alert_types';
import {
  GetPlaybookAlertInputSchema,
  SearchPlaybookAlertsInputSchema,
  UpdatePlaybookAlertInputSchema,
} from './alert_types';

const PLAYBOOK_ALERT_API = `${API_ORIGIN}/playbook-alert`;

interface PlaybookStatus {
  status_code?: string;
  status_message?: string;
}

/** The Playbook Alert API reports some failures as status_code Error inside a 200 body. */
const throwOnStatusError = (action: string, body: PlaybookStatus & { status?: unknown }) => {
  const status = (typeof body?.status === 'object' ? body.status : body) as PlaybookStatus;
  if (status?.status_code === 'Error') {
    throw new Error(
      `${action} failed: ${status.status_message ?? 'Recorded Future returned Error'}`
    );
  }
};

export const playbookAlertActions: ConnectorSpec['actions'] = {
  searchPlaybookAlerts: {
    isTool: true,
    scope: 'read',
    description:
      'Search Recorded Future Playbook Alerts (domain abuse, identity exposures, vulnerabilities, third-party risk, code repository leakage and more) ' +
      'by category, status, priority, assignee, entity and created or updated time range. ' +
      'Returns one page of alert previews in data with counts and next_offset; pass next_offset as offset for the next page. ' +
      'Open one alert with getPlaybookAlert.',
    input: SearchPlaybookAlertsInputSchema,
    handler: async (ctx, input: SearchPlaybookAlertsInput) => {
      const { data } = await ctx.client.post(`${PLAYBOOK_ALERT_API}/search`, input);
      throwOnStatusError('searchPlaybookAlerts', data);
      return data;
    },
  },

  getPlaybookAlert: {
    isTool: true,
    scope: 'read',
    description:
      'Fetch one Recorded Future Playbook Alert by id. Without category it returns the common preview (status, priority, assignee, title, category). ' +
      'With category (the value shown by searchPlaybookAlerts or the preview) it returns that category detail: the evidence panels and recommended actions.',
    input: GetPlaybookAlertInputSchema,
    handler: async (ctx, input: GetPlaybookAlertInput) => {
      const { playbookAlertId, category, panels } = input;
      const id = encodeURIComponent(playbookAlertId);
      const { data } = category
        ? await ctx.client.post(
            `${PLAYBOOK_ALERT_API}/${PLAYBOOK_ALERT_DETAIL_ROUTES[category]}/${id}`,
            panels ? { panels } : {}
          )
        : await ctx.client.get(`${PLAYBOOK_ALERT_API}/common/${id}`);
      throwOnStatusError('getPlaybookAlert', data);
      return data;
    },
  },

  updatePlaybookAlert: {
    isTool: true,
    scope: 'destroy',
    description:
      'Change the status, priority, assignee or reopen setting of one Recorded Future Playbook Alert, or add a log entry. ' +
      'Acknowledge with status InProgress, resolve with Resolved, dismiss with Dismissed, reopen with New. ' +
      'Recorded Future returns only a status message; read the alert back with getPlaybookAlert to confirm.',
    input: UpdatePlaybookAlertInputSchema,
    handler: async (ctx, input: UpdatePlaybookAlertInput) => {
      const { playbookAlertId, ...changes } = input;
      const { data } = await ctx.client.put(
        `${PLAYBOOK_ALERT_API}/common/${encodeURIComponent(playbookAlertId)}`,
        changes
      );
      throwOnStatusError('updatePlaybookAlert', data);
      return data;
    },
  },
};
