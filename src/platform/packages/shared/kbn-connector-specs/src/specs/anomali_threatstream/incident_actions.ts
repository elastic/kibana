/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { definedParams, tsRequest } from './client';
import {
  CreateIncidentInputSchema,
  GetIncidentInputSchema,
  ListIncidentsInputSchema,
  UpdateIncidentInputSchema,
  type CreateIncidentInput,
  type GetIncidentInput,
  type ListIncidentsInput,
  type UpdateIncidentInput,
} from './types';

const INVESTIGATION_PATH = '/api/v1/investigation/';

type Associations = NonNullable<CreateIncidentInput['associations']>;

/** Investigation elements as ThreatStream takes them; observables are r_type intelligence2. */
export const toElements = (associations: Associations) =>
  associations.map((association) => ({
    r_type: association.type === 'intelligence' ? 'intelligence2' : association.type,
    r_id: association.id,
    ...(association.addRelatedIndicators === undefined
      ? {}
      : { add_related_indicators: association.addRelatedIndicators ? 1 : 0 }),
  }));

const investigationBody = (input: Omit<CreateIncidentInput, 'name'> & { name?: string }) => ({
  ...definedParams({
    name: input.name,
    description: input.description,
    priority: input.severity,
    status: input.status,
    tlp: input.tlp,
    assignee_id: input.assigneeId,
    assignee_type: input.assigneeType,
  }),
  ...(input.tags === undefined ? {} : { tags: input.tags }),
  ...(input.associations === undefined ? {} : { elements: toElements(input.associations) }),
});

export const incidentActions: ConnectorSpec['actions'] = {
  // Creates a record in the shared ThreatStream tenant that the connector cannot delete.
  createIncident: {
    isTool: false,
    scope: 'write',
    description:
      'Create a ThreatStream investigation (the object with status, priority, assignee and linked entities), for example from an alert: name, description, severity (priority), status, TLP, tags, assignee and associations (actors, campaigns, observables and other threat-model entities). Returns the new investigation with its id.',
    input: CreateIncidentInputSchema,
    handler: async (ctx, input: CreateIncidentInput) =>
      tsRequest(ctx, 'createIncident', {
        method: 'POST',
        path: INVESTIGATION_PATH,
        data: investigationBody(input),
      }),
  },

  // Changes the state and owner of a shared investigation.
  updateIncident: {
    isTool: false,
    scope: 'destroy',
    description:
      'Update an investigation by id: status, severity (priority), assignee and associations, in one request. Give at least one field. associations are sent as investigation elements in the same request.',
    input: UpdateIncidentInputSchema,
    handler: async (ctx, input: UpdateIncidentInput) => {
      const { id, ...fields } = input;
      return tsRequest(ctx, 'updateIncident', {
        method: 'PATCH',
        path: `${INVESTIGATION_PATH}${id}/`,
        data: investigationBody(fields),
      });
    },
  },

  getIncident: {
    isTool: true,
    scope: 'read',
    description:
      'Fetch one ThreatStream investigation by id: name, description, status, priority, TLP, tags, assignee, created and modified time, and elements (the number of linked entities). List the linked entities with listAssociations (entityType investigation).',
    input: GetIncidentInputSchema,
    handler: async (ctx, input: GetIncidentInput) =>
      tsRequest(ctx, 'getIncident', {
        method: 'GET',
        path: `${INVESTIGATION_PATH}${input.id}/`,
      }),
  },

  listIncidents: {
    isTool: true,
    scope: 'read',
    description:
      'List ThreatStream investigations, optionally filtered by status (for example in-progress for open ones) and sorted. Returns one page: meta (limit, offset, next, total_count) and objects.',
    input: ListIncidentsInputSchema,
    handler: async (ctx, input: ListIncidentsInput) =>
      tsRequest(ctx, 'listIncidents', {
        method: 'GET',
        path: INVESTIGATION_PATH,
        params: definedParams({
          status: input.status,
          order_by: input.orderBy,
          limit: input.limit,
          offset: input.offset,
        }),
      }),
  },
};
