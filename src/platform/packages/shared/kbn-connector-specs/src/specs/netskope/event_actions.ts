/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { apiUrl, checkDatasearch, defined, joinQuery, quote, vendorError } from './client';
import { DEFAULT_WINDOW_SECONDS } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  ListAlertsInput,
  ListEventsInput,
  ListIncidentsInput,
  UpdateIncidentInput,
} from './types';
import {
  ListAlertsInputSchema,
  ListEventsInputSchema,
  ListIncidentsInputSchema,
  UpdateIncidentInputSchema,
} from './types';

/** One page of a REST API v2 search; a search Netskope reports as FAILED is thrown. */
const search = async (
  ctx: ActionContext,
  action: string,
  path: string,
  params: Record<string, unknown>
) => {
  const { data } = await ctx.client
    .get(apiUrl(ctx, path), { params: defined(params) })
    .catch(vendorError(action));
  return checkDatasearch(action, data);
};

const timeAndPage = (input: {
  startTime?: number;
  endTime?: number;
  limit?: number;
  offset?: number;
}) => ({
  starttime: input.startTime,
  endtime: input.endTime,
  limit: input.limit,
  offset: input.offset,
});

/**
 * Netskope refuses an incident search and an audit or infrastructure event search (HTTP 400) unless
 * both starttime and endtime are sent: a missing end is now, a missing start 24 hours before the end.
 */
const withDefaultWindow = <T extends { startTime?: number; endTime?: number }>(input: T): T => {
  // A start in the future keeps the end on the start, so the connector never sends end < start.
  const endTime = input.endTime ?? Math.max(Math.floor(Date.now() / 1000), input.startTime ?? 0);
  const startTime = input.startTime ?? Math.max(0, endTime - DEFAULT_WINDOW_SECONDS);
  return { ...input, startTime, endTime };
};

/** Audit and infrastructure events have their own routes; the other types use datasearch. */
const isDataRoute = (eventType: ListEventsInput['eventType']): boolean =>
  eventType === 'audit' || eventType === 'infrastructure';

const eventPath = (eventType: ListEventsInput['eventType']): string =>
  isDataRoute(eventType)
    ? `/api/v2/events/data/${eventType}`
    : `/api/v2/events/datasearch/${eventType}`;

export const eventActions: ConnectorSpec['actions'] = {
  listAlerts: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listAlerts,
    input: ListAlertsInputSchema,
    handler: async (ctx, input: ListAlertsInput) =>
      search(ctx, 'listAlerts', '/api/v2/events/datasearch/alert', {
        ...timeAndPage(input),
        query: joinQuery(
          [input.alertType ? `alert_type eq ${quote(input.alertType)}` : undefined],
          input.query
        ),
        fields: input.fields,
      }),
  },

  listIncidents: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listIncidents,
    input: ListIncidentsInputSchema,
    handler: async (ctx, input: ListIncidentsInput) =>
      search(ctx, 'listIncidents', '/api/v2/events/datasearch/incident', {
        ...timeAndPage(withDefaultWindow(input)),
        query: joinQuery(
          [
            input.severity ? `severity eq ${quote(input.severity)}` : undefined,
            input.status ? `status eq ${quote(input.status)}` : undefined,
            input.policy ? `policy eq ${quote(input.policy)}` : undefined,
          ],
          input.query
        ),
      }),
  },

  updateIncident: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateIncident,
    input: UpdateIncidentInputSchema,
    handler: async (ctx, input: UpdateIncidentInput) => {
      const base = { incidentId: input.incidentId, field: input.field, newValue: input.newValue };
      const { data } = await ctx.client
        .patch(apiUrl(ctx, '/api/v2/incidents/update'), {
          payload: [
            {
              object_id: input.incidentId,
              field: input.field,
              old_value: input.oldValue,
              new_value: input.newValue,
              user: input.user,
            },
          ],
        })
        .catch(vendorError('updateIncident'));
      return { ...base, ok: true, result: data };
    },
  },

  listEvents: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listEvents,
    input: ListEventsInputSchema,
    handler: async (ctx, input: ListEventsInput) =>
      search(ctx, 'listEvents', eventPath(input.eventType), {
        ...timeAndPage(isDataRoute(input.eventType) ? withDefaultWindow(input) : input),
        query: input.query,
        type: input.auditType,
        fields: input.fields,
      }),
  },
};
