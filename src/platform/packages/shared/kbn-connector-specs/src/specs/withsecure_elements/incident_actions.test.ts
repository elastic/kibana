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
import {
  API,
  COMMENT_ADDED,
  INCIDENT_ID,
  INCIDENT_NOT_FOUND,
  INCIDENT_UPDATED,
  makeCtx,
  ORGANIZATION_ID,
  run,
} from './test_helpers';

const START = '2026-01-30T09:00:00Z';
const END = '2026-01-31T09:00:00Z';

describe('WithSecure Elements incident actions', () => {
  it.each([
    ['listIncidents', {}, '/incidents/v1/incidents?archived=false&limit=20'],
    [
      'listIncidents',
      {
        organizationId: ORGANIZATION_ID,
        status: ['new', 'inProgress'],
        riskLevel: ['high', 'severe'],
        resolution: ['incident'],
        createdAfter: START,
        createdBefore: END,
        archived: true,
        order: 'asc',
        limit: 50,
        anchor: 'next-page-ref',
      },
      `/incidents/v1/incidents?organizationId=${ORGANIZATION_ID}&status=new&status=inProgress&riskLevel=high&riskLevel=severe&resolution=incident&createdTimestampStart=${START}&createdTimestampEnd=${END}&archived=true&order=asc&limit=50&anchor=next-page-ref`,
    ],
    [
      'listIncidents',
      { updatedAfter: START, updatedBefore: END },
      `/incidents/v1/incidents?updatedTimestampStart=${START}&updatedTimestampEnd=${END}&archived=false&limit=20`,
    ],
    // archived=false could hide the incident that the caller asks for.
    [
      'listIncidents',
      { incidentId: INCIDENT_ID },
      `/incidents/v1/incidents?incidentId=${INCIDENT_ID}&limit=20`,
    ],
    [
      'listIncidents',
      { incidentId: INCIDENT_ID, archived: false },
      `/incidents/v1/incidents?incidentId=${INCIDENT_ID}&archived=false&limit=20`,
    ],
    [
      'listDetections',
      { incidentId: INCIDENT_ID },
      `/incidents/v1/detections?incidentId=${INCIDENT_ID}&limit=20`,
    ],
    [
      'listDetections',
      {
        incidentId: INCIDENT_ID,
        organizationId: ORGANIZATION_ID,
        limit: 100,
        anchor: 'next-page-ref',
      },
      `/incidents/v1/detections?incidentId=${INCIDENT_ID}&organizationId=${ORGANIZATION_ID}&limit=100&anchor=next-page-ref`,
    ],
    [
      'listIncidentUpdates',
      { incidentId: INCIDENT_ID, organizationId: ORGANIZATION_ID, type: 'comment' },
      `/incidents/v1/updates?incidentId=${INCIDENT_ID}&organizationId=${ORGANIZATION_ID}&type=comment&limit=50`,
    ],
  ])('%s with %j reads one page', async (name, input, path) => {
    const page = { items: [{ incidentId: INCIDENT_ID }], nextAnchor: 'next-page-ref' };
    const { ctx, calls } = makeCtx(() => page);
    await expect(run(incidentActions, name, ctx, input)).resolves.toEqual(page);
    expect(calls.map((config) => [config.method, axios.getUri(config)])).toEqual([
      ['GET', `${API}${path}`],
    ]);
  });

  describe('updateIncidentStatus', () => {
    it.each([[{ status: 'closed', resolution: 'incident' }], [{ status: 'inProgress' }]])(
      'sends %j for one incident',
      async (change) => {
        const { ctx, calls } = makeCtx(() => INCIDENT_UPDATED);
        await expect(
          run(incidentActions, 'updateIncidentStatus', ctx, { incidentId: INCIDENT_ID, ...change })
        ).resolves.toEqual({
          target: INCIDENT_ID,
          status: 204,
          transactionId: '0000-d1467e4907a54c87',
        });
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ method: 'PATCH', url: `${API}/incidents/v1/incidents` });
        expect(calls[0].data).toEqual({ targets: [INCIDENT_ID], ...change });
        expect(calls[0].validateStatus?.(207)).toBe(true);
      }
    );

    it('fails when WithSecure does not know the incident', async () => {
      const { ctx } = makeCtx(() => INCIDENT_NOT_FOUND);
      await expect(
        run(incidentActions, 'updateIncidentStatus', ctx, {
          incidentId: INCIDENT_ID,
          status: 'monitoring',
        })
      ).rejects.toThrow('Incident ID not found');
    });
  });

  describe('addIncidentComment', () => {
    const input = { incidentId: INCIDENT_ID, comment: 'example comment' };

    it('sends the comment and returns it', async () => {
      const { ctx, calls } = makeCtx(() => COMMENT_ADDED);
      await expect(run(incidentActions, 'addIncidentComment', ctx, input)).resolves.toEqual({
        incidentId: INCIDENT_ID,
        comment: 'example comment',
      });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ method: 'POST', url: `${API}/incidents/v1/comments` });
      expect(calls[0].data).toEqual({ targets: [INCIDENT_ID], comment: 'example comment' });
    });

    // WithSecure confirms a comment with 200, so the status tells nothing.
    it.each([['<html><title>Sign in</title></html>'], [{}], [{ items: [] }]])(
      'fails when the answer is %j, without the comment',
      async (answer) => {
        const { ctx } = makeCtx(() => answer);
        await expect(run(incidentActions, 'addIncidentComment', ctx, input)).rejects.toThrow(
          'WithSecure answered without the comment, so it is not confirmed. Read listIncidentUpdates before you try again.'
        );
      }
    );
  });
});
