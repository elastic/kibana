/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import { incidentActions } from './incident_actions';
import { INCIDENT_UUID, INCIDENTS_API, makeCtx, RESPONSE_ID, run } from './test_helpers';

const filter = 'incident.create_time >= timestamp("2024-10-01T12:41:39+00:00")';

describe('ESET PROTECT incident actions', () => {
  it.each([
    ['listIncidents', {}, '/v3/incidents', { pageSize: '20' }],
    [
      'listIncidents',
      { filter, orderBy: 'create_time desc', pageSize: 50, pageToken: 'next' },
      '/v3/incidents',
      { filter, orderBy: 'create_time desc', pageSize: '50', pageToken: 'next' },
    ],
    ['getIncident', { incidentUuid: INCIDENT_UUID }, `/v3/incidents/${INCIDENT_UUID}`, {}],
    [
      'listIncidentIndicators',
      { incidentUuid: INCIDENT_UUID, pageToken: 'next' },
      `/v3/incidents/${INCIDENT_UUID}/indicators`,
      { view: 'INDICATOR_VIEW_FULL', pageSize: '20', pageToken: 'next' },
    ],
  ])('reads with %s %j', async (name, input, path, params) => {
    const answer = { nextPageToken: 'next' };
    const { ctx, calls } = makeCtx(() => answer);
    await expect(run(incidentActions, name, ctx, input)).resolves.toEqual(answer);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('GET');
    const url = new URL(axios.getUri(calls[0]));
    expect(`${url.origin}${url.pathname}`).toBe(`${INCIDENTS_API}${path}`);
    // The dates of a filter hold a plus sign, which ESET must not read as a space.
    expect(Object.fromEntries(url.searchParams)).toEqual(params);
  });

  it.each([
    ['listIncidents', {}],
    ['getIncident', { incidentUuid: INCIDENT_UUID }],
    ['listIncidentIndicators', { incidentUuid: INCIDENT_UUID }],
  ])('reads the pending result of %s', async (name, input) => {
    const { ctx, calls } = makeCtx();
    await run(incidentActions, name, ctx, { ...input, responseId: RESPONSE_ID });
    expect(calls[0].headers).toEqual({ 'response-id': RESPONSE_ID });
    expect(axios.getUri(calls[0])).not.toContain(RESPONSE_ID);
  });
});
