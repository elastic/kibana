/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import type { MultiStatus } from './client';
import { itemOf, withSecureRequest } from './client';
import {
  AddIncidentCommentInputSchema,
  ListDetectionsInputSchema,
  ListIncidentsInputSchema,
  ListIncidentUpdatesInputSchema,
  UpdateIncidentStatusInputSchema,
} from './types';
import type {
  AddIncidentCommentInput,
  ListDetectionsInput,
  ListIncidentsInput,
  ListIncidentUpdatesInput,
  UpdateIncidentStatusInput,
} from './types';

const INCIDENTS_PATH = '/incidents/v1/incidents';

export const incidentActions: ConnectorSpec['actions'] = {
  listIncidents: {
    isTool: true,
    scope: 'read',
    description:
      'List incidents, which WithSecure also calls Broad Context Detections, or read one with incidentId. Returns items and, when there is another page, nextAnchor. Each item has its incidentId, name, status, resolution, riskLevel and organizationId. Without incidentId, archived incidents are left out: set archived to true to include them. An incident has no deviceId: read its detections with listDetections.',
    input: ListIncidentsInputSchema,
    handler: async (ctx, input: ListIncidentsInput) =>
      withSecureRequest(ctx, {
        method: 'GET',
        path: INCIDENTS_PATH,
        params: {
          incidentId: input.incidentId,
          organizationId: input.organizationId,
          status: input.status,
          riskLevel: input.riskLevel,
          resolution: input.resolution,
          createdTimestampStart: input.createdAfter,
          createdTimestampEnd: input.createdBefore,
          updatedTimestampStart: input.updatedAfter,
          updatedTimestampEnd: input.updatedBefore,
          // WithSecure advises archived=false for a search. With an ID, it could hide the incident.
          archived: input.archived ?? (input.incidentId ? undefined : false),
          order: input.order,
          limit: input.limit,
          anchor: input.anchor,
        },
      }),
  },

  listDetections: {
    isTool: true,
    scope: 'read',
    description:
      'List the detections of one incident. Returns items and, when there is another page, nextAnchor. Each item can have the deviceId, the process (exeName, exePath, exeHash, pid and the start of its command line in cmdl), the user name and the MITRE ATT&CK techniques. An incident can touch several devices, and a detection can name none: read every page before you list them.',
    input: ListDetectionsInputSchema,
    handler: async (ctx, input: ListDetectionsInput) =>
      withSecureRequest(ctx, {
        method: 'GET',
        path: '/incidents/v1/detections',
        params: { ...input },
      }),
  },

  listIncidentUpdates: {
    isTool: true,
    scope: 'read',
    description:
      'List the history of one incident: comments, changes of status or risk, new detections and response actions, with their origin. Returns items and, when there is another page, nextAnchor. Use it to check a comment or a change of status.',
    input: ListIncidentUpdatesInputSchema,
    handler: async (ctx, input: ListIncidentUpdatesInput) =>
      withSecureRequest(ctx, {
        method: 'GET',
        path: '/incidents/v1/updates',
        params: { ...input },
      }),
  },

  updateIncidentStatus: {
    isTool: true,
    scope: 'destroy',
    description:
      'Change the status of one incident. Call it only when the user or your instructions ask for it. Read the incident with listIncidents first, because the new status replaces the current one. To close an incident, set status to closed and give a resolution. It fails when WithSecure refuses the change.',
    input: UpdateIncidentStatusInputSchema,
    handler: async (ctx, { incidentId, status, resolution }: UpdateIncidentStatusInput) => {
      const answer = await withSecureRequest<MultiStatus>(ctx, {
        method: 'PATCH',
        path: INCIDENTS_PATH,
        data: { targets: [incidentId], status, resolution },
        expectedStatus: 207,
      });
      return itemOf(answer, 204);
    },
  },

  addIncidentComment: {
    isTool: true,
    scope: 'write',
    description:
      'Add a comment to one incident. Returns the comment. After a timeout or a status of 500 or more, read listIncidentUpdates before you send it again, because the comment may have been added.',
    input: AddIncidentCommentInputSchema,
    handler: async (ctx, { incidentId, comment }: AddIncidentCommentInput) => {
      const { items: [added] = [] } = await withSecureRequest<{ items?: unknown[] }>(ctx, {
        method: 'POST',
        path: '/incidents/v1/comments',
        data: { targets: [incidentId], comment },
      });
      // The page of a proxy can answer 200 too, so only the returned comment confirms the change.
      if (!added) {
        throw new Error(
          'WithSecure answered without the comment, so it is not confirmed. Read listIncidentUpdates before you try again.'
        );
      }
      return added;
    },
  },
};
