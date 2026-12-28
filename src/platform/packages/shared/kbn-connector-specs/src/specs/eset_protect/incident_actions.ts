/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { esetRequest } from './client';
import {
  IncidentInputSchema,
  ListIncidentIndicatorsInputSchema,
  ListIncidentsInputSchema,
} from './types';
import type { IncidentInput, ListIncidentIndicatorsInput, ListIncidentsInput } from './types';

const INCIDENTS_PATH = '/v3/incidents';

export const incidentActions: ConnectorSpec['actions'] = {
  listIncidents: {
    isTool: true,
    scope: 'read',
    description:
      'List the incidents. ESET PROTECT needs an offer with EDR or XDR. Examples of filter: incident.create_time >= timestamp("2024-10-01T12:41:39+00:00") and displayName.contains("abc"). The list can leave out the affected devices and the indicators of an incident: read affectedAssets with getIncident. Returns incidents, which can be missing when nothing matches, and nextPageToken when there is another page.',
    input: ListIncidentsInputSchema,
    handler: async (ctx, { responseId, ...params }: ListIncidentsInput) =>
      esetRequest(ctx, {
        method: 'GET',
        service: 'incident-management',
        path: INCIDENTS_PATH,
        params,
        responseId,
      }),
  },

  getIncident: {
    isTool: true,
    scope: 'read',
    description:
      'Get one incident: name, status, severity, dates, and the devices and identities it affects. affectedAssets holds only their UUIDs: read the name of a device with getDevice.',
    input: IncidentInputSchema,
    handler: async (ctx, { incidentUuid, responseId }: IncidentInput) =>
      esetRequest(ctx, {
        method: 'GET',
        service: 'incident-management',
        path: `${INCIDENTS_PATH}/${encodeURIComponent(incidentUuid)}`,
        responseId,
      }),
  },

  listIncidentIndicators: {
    isTool: true,
    scope: 'read',
    description:
      'List the indicators of one incident: files, processes and hashes, with ECS field names. The hash is in file.hash or, for a process, in process.hash, as sha1 or sha256. It can be missing. Take the device from affectedAssets of getIncident. Returns indicators and, when there is another page, nextPageToken.',
    input: ListIncidentIndicatorsInputSchema,
    handler: async (ctx, { incidentUuid, responseId, ...params }: ListIncidentIndicatorsInput) =>
      esetRequest(ctx, {
        method: 'GET',
        service: 'incident-management',
        path: `${INCIDENTS_PATH}/${encodeURIComponent(incidentUuid)}/indicators`,
        // The default view does not promise the hashes.
        params: { view: 'INDICATOR_VIEW_FULL', ...params },
        responseId,
      }),
  },
};
