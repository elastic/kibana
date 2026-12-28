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
  AddAssociationInputSchema,
  ListAssociationsInputSchema,
  ListThreatModelsInputSchema,
  type AddAssociationInput,
  type ListAssociationsInput,
  type ListThreatModelsInput,
} from './sandbox_association_types';

const INVESTIGATION_ELEMENT_PATH = '/api/v1/investigationelement/';

/** Investigation elements name observables intelligence2. */
const toElementType = (type: string): string => (type === 'intelligence' ? 'intelligence2' : type);

export const associationActions: ConnectorSpec['actions'] = {
  // Links entities in the shared threat-model graph (visible on both entities).
  addAssociation: {
    isTool: false,
    scope: 'write',
    description:
      'Link ids of one entity type to one ThreatStream threat-model entity or investigation in a single request. Use associatedEntityType intelligence for observables. Check the links with listAssociations.',
    input: AddAssociationInputSchema,
    handler: async (ctx, input: AddAssociationInput) =>
      input.entityType === 'investigation'
        ? tsRequest(ctx, 'addAssociation', {
            method: 'POST',
            path: INVESTIGATION_ELEMENT_PATH,
            data: {
              objects: input.ids.map((id) => ({
                investigation_id: input.entityId,
                r_type: toElementType(input.associatedEntityType),
                r_id: id,
              })),
            },
          })
        : tsRequest(ctx, 'addAssociation', {
            method: 'POST',
            path: `/api/v1/${input.entityType}/${input.entityId}/${input.associatedEntityType}/bulk_add/`,
            data: { ids: input.ids },
          }),
  },

  listAssociations: {
    isTool: true,
    scope: 'read',
    description:
      'List the entities of one type linked to a ThreatStream threat-model entity or investigation (for an investigation, items carry r_type and r_id). Returns one page: meta (limit, offset, next, total_count) and objects.',
    input: ListAssociationsInputSchema,
    handler: async (ctx, input: ListAssociationsInput) =>
      input.entityType === 'investigation'
        ? tsRequest(ctx, 'listAssociations', {
            method: 'GET',
            path: INVESTIGATION_ELEMENT_PATH,
            params: definedParams({
              investigation_id: input.entityId,
              r_type: toElementType(input.associatedEntityType),
              limit: input.limit,
              offset: input.offset,
            }),
          })
        : tsRequest(ctx, 'listAssociations', {
            method: 'GET',
            path: `/api/v1/${input.entityType}/${input.entityId}/${input.associatedEntityType}/`,
            params: definedParams({ limit: input.limit, offset: input.offset }),
          }),
  },

  listThreatModels: {
    isTool: true,
    scope: 'read',
    description:
      'Search ThreatStream threat-model entities (actors, attack patterns, campaigns, incidents, malware, signatures, threat bulletins, TTPs, vulnerabilities) by type and name. Returns one page: meta (limit, offset, next, total_count) and objects with id, name and model_type.',
    input: ListThreatModelsInputSchema,
    handler: async (ctx, input: ListThreatModelsInput) =>
      tsRequest(ctx, 'listThreatModels', {
        method: 'GET',
        path: '/api/v1/threat_model_search/',
        params: definedParams({
          model_type: input.modelType,
          ['name__contains']: input.name,
          limit: input.limit,
          offset: input.offset,
        }),
      }),
  },
};
