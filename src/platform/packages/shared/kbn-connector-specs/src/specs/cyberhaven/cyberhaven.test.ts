/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Cyberhaven } from './cyberhaven';

const API_URL = 'https://acme.cyberhaven.io/public';
const TOKEN_URL = `${API_URL}/v2/auth/token/access`;
const INCIDENT_ID =
  'y2OxG40Bxx1J4ibL0kNP-b9cbf6ca-b356-4638-9dbd-64877ffba9ea_b96e518f-192a-4451-8ccc-b406b595f4c6';
const USER_ID = 'Xq3PZbL8sRdT0uVwYzA1bC2dE3fG';
const INCIDENT = {
  id: INCIDENT_ID,
  status: 'closed',
  close_reason: 'invalid_data_mislabled',
  close_note: 'The dataset label was wrong',
  assigned_to: USER_ID,
  last_modified: '2026-12-01T10:00:00Z',
  policy: { id: 'p1', name: 'Source code to personal cloud', severity: 'high' },
  user: { id: 'endpoint-user-1' },
  event_lineage_id: { start_event_id: 'e1', end_event_id: 'e2' },
};
const USER = {
  id: USER_ID,
  name: 'Ana Analyst',
  email: 'ana@example.com',
  status: 'active',
  role_ids: ['r1'],
  scope_id: 's1',
};

const { actions } = Cyberhaven;
const mockRequest = jest.fn();
let keyCount = 0;
let ctx: ActionContext;

const run = async (name: string, input: Record<string, unknown>) =>
  actions[name].handler(ctx, actions[name].input.parse(input));
const accepts = (name: string, input: Record<string, unknown>) =>
  actions[name].input.safeParse(input).success;
const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });
/** Answers the token exchange, then the action's request with `reply` (or rejects with it). */
const respond = (reply: unknown) =>
  mockRequest.mockImplementation(async ({ url }: { url: string }) => {
    if (url === TOKEN_URL) return { data: { access_token: 'access-1' } };
    if (reply instanceof Error) throw reply;
    return { data: reply };
  });
const actionCall = () => mockRequest.mock.calls[1][0];

beforeEach(() => {
  mockRequest.mockReset();
  // No session cache in this context, so every action exchanges the API key first.
  ctx = {
    client: { request: mockRequest },
    config: { apiUrl: API_URL },
    secrets: { authType: 'bearer', token: `ch_key_${++keyCount}` },
    log: { debug: jest.fn() },
  } as unknown as ActionContext;
});

describe('Cyberhaven connector', () => {
  it('exposes the three actions; only the reads are agent tools', () => {
    expect(Object.keys(actions).sort()).toEqual(['getIncident', 'getUser', 'updateIncident']);
    expect(actions.getIncident).toMatchObject({ isTool: true, scope: 'read' });
    expect(actions.getUser).toMatchObject({ isTool: true, scope: 'read' });
    expect(actions.updateIncident).toMatchObject({ isTool: false, scope: 'destroy' });
    expect(Cyberhaven.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
    expect(Cyberhaven.test.enabled).toBe(true);
  });

  it.each([
    [`${API_URL}`, true],
    [`${API_URL}/`, true],
    ['https://cyberhaven.example.com:8443/proxy/public', true],
    ['http://acme.cyberhaven.io/public', false],
    ['https://acme.cyberhaven.io', false],
    ['https://acme.cyberhaven.io/public/v2', false],
    [`${API_URL}?tenant=acme`, false],
    [`${API_URL}#top`, false],
    ['https://user:secret@acme.cyberhaven.io/public', false],
    [`https://${'a'.repeat(2040)}.io/public`, false],
  ])('the API URL %s is accepted: %s', (apiUrl, valid) => {
    expect(Cyberhaven.schema?.safeParse({ apiUrl }).success).toBe(valid);
  });

  describe('getIncident', () => {
    it('lists incidents with an ID filter and returns the Cyberhaven response', async () => {
      const reply = { type: 'incidents', size: 1, resources: [INCIDENT] };
      respond(reply);

      await expect(run('getIncident', { incidentId: INCIDENT_ID })).resolves.toEqual(reply);
      expect(actionCall()).toEqual({
        method: 'POST',
        url: `${API_URL}/v2/incidents/list`,
        data: { filter: { incident_ids: [INCIDENT_ID] }, page_request: { size: 1 } },
        params: undefined,
        headers: { Authorization: 'Bearer access-1' },
      });
    });

    it('returns a reply that has the incident and an errors list as received', async () => {
      const reply = {
        type: 'incidents',
        size: 1,
        resources: [INCIDENT],
        errors: [{ code: 13, message: 'partial failure' }],
      };
      respond(reply);

      await expect(run('getIncident', { incidentId: INCIDENT_ID })).resolves.toEqual(reply);
    });

    it('fails with [404] when Cyberhaven returns no incident with the ID', async () => {
      respond({ type: 'incidents', size: 0, resources: [] });

      await expect(run('getIncident', { incidentId: 'unknown' })).rejects.toThrow(
        '[404] getIncident: no Cyberhaven incident has ID unknown'
      );
    });

    it('fails with the Cyberhaven error, not [404], when the reply has errors and no incident', async () => {
      respond({
        type: 'incidents',
        size: 0,
        resources: [],
        errors: [{ code: 13, message: 'internal error' }],
      });

      await expect(run('getIncident', { incidentId: INCIDENT_ID })).rejects.toThrow(
        /^\[200\] getIncident: internal error$/
      );
    });

    it('fails with the Cyberhaven status and message', async () => {
      respond(httpError(403, { errors: [{ code: 7, message: 'permission denied' }] }));

      await expect(run('getIncident', { incidentId: INCIDENT_ID })).rejects.toMatchObject({
        message: '[403] getIncident: permission denied',
        response: { status: 403 },
      });
    });

    it('bounds the incident ID', () => {
      expect(accepts('getIncident', { incidentId: 'x'.repeat(256) })).toBe(true);
      expect(accepts('getIncident', { incidentId: 'x'.repeat(257) })).toBe(false);
      expect(accepts('getIncident', { incidentId: '' })).toBe(false);
      expect(accepts('getIncident', { incidentId: '   ' })).toBe(false);
      expect(accepts('getIncident', {})).toBe(false);
    });

    it.each(['.', '..', ' .. '])('refuses %j as an incident ID', (incidentId) => {
      expect(accepts('getIncident', { incidentId })).toBe(false);
      expect(accepts('updateIncident', { incidentId, status: 'open' })).toBe(false);
    });
  });

  describe('updateIncident', () => {
    it('patches only the given fields and names them in the fields parameter', async () => {
      const reply = { type: 'incidents', size: 1, resources: [INCIDENT] };
      respond(reply);

      await expect(
        run('updateIncident', {
          incidentId: INCIDENT_ID,
          closeNote: 'The dataset label was wrong',
          status: 'closed',
          closeReason: 'invalid_data_mislabled',
        })
      ).resolves.toEqual(reply);
      expect(actionCall()).toEqual({
        method: 'PATCH',
        url: `${API_URL}/v2/incidents/${INCIDENT_ID}`,
        params: { fields: 'status,close_reason,close_note' },
        data: {
          status: 'closed',
          close_reason: 'invalid_data_mislabled',
          close_note: 'The dataset label was wrong',
        },
        headers: { Authorization: 'Bearer access-1' },
      });
    });

    it('succeeds when the incident already has the values, and sends them again on a repeat call', async () => {
      const reply = { type: 'incidents', size: 1, resources: [{ ...INCIDENT, status: 'closed' }] };
      respond(reply);
      const input = { incidentId: INCIDENT_ID, status: 'closed', closeReason: 'valid' };

      await expect(run('updateIncident', input)).resolves.toEqual(reply);
      await expect(run('updateIncident', input)).resolves.toEqual(reply);
      const patches = mockRequest.mock.calls.filter(([{ method }]) => method === 'PATCH');
      expect(patches).toHaveLength(2);
      expect(patches[1][0]).toEqual(patches[0][0]);
    });

    it('sends only the assignee, and encodes the incident ID into the path', async () => {
      respond({ type: 'incidents', size: 1, resources: [INCIDENT] });

      await run('updateIncident', { incidentId: 'a/b?c', assignee: 'ana@example.com' });

      expect(actionCall()).toMatchObject({
        url: `${API_URL}/v2/incidents/a%2Fb%3Fc`,
        params: { fields: 'assigned_to' },
        data: { assigned_to: 'ana@example.com' },
      });
    });

    it('fails with the Cyberhaven status and message', async () => {
      respond(httpError(404, { errors: [{ code: 5, message: 'incident not found' }] }));

      await expect(
        run('updateIncident', { incidentId: 'unknown', status: 'open' })
      ).rejects.toThrow('[404] updateIncident: incident not found');
    });

    it('requires at least one field to change and bounds every input', () => {
      expect(accepts('updateIncident', { incidentId: INCIDENT_ID })).toBe(false);
      expect(accepts('updateIncident', { incidentId: INCIDENT_ID, status: 'open' })).toBe(true);
      expect(accepts('updateIncident', { incidentId: INCIDENT_ID, status: 'resolved' })).toBe(
        false
      );
      expect(accepts('updateIncident', { incidentId: INCIDENT_ID, closeReason: 'other' })).toBe(
        false
      );
      expect(accepts('updateIncident', { incidentId: INCIDENT_ID, closeNote: '' })).toBe(true);
      expect(
        accepts('updateIncident', { incidentId: INCIDENT_ID, closeNote: 'x'.repeat(4000) })
      ).toBe(true);
      expect(
        accepts('updateIncident', { incidentId: INCIDENT_ID, closeNote: 'x'.repeat(4001) })
      ).toBe(false);
      expect(accepts('updateIncident', { incidentId: INCIDENT_ID, assignee: '' })).toBe(false);
      expect(
        accepts('updateIncident', { incidentId: INCIDENT_ID, assignee: 'x'.repeat(257) })
      ).toBe(false);
      expect(accepts('updateIncident', { incidentId: 'x'.repeat(257), status: 'open' })).toBe(
        false
      );
      expect(accepts('updateIncident', { incidentId: INCIDENT_ID, assignee: '  ' })).toBe(false);
    });

    it('rejects an unknown or misspelled field instead of dropping it', () => {
      expect(
        accepts('updateIncident', {
          incidentId: INCIDENT_ID,
          status: 'open',
          close_note: 'Reopened',
        })
      ).toBe(false);
    });

    it('asks for status "closed" and a close reason together', () => {
      const messages = (input: Record<string, unknown>) =>
        actions.updateIncident.input
          .safeParse({ incidentId: INCIDENT_ID, ...input })
          .error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);

      expect(messages({ status: 'closed' })).toEqual([
        'closeReason: Give closeReason when status is "closed"',
      ]);
      expect(messages({ status: 'closed', closeNote: 'Reviewed' })).toEqual([
        'closeReason: Give closeReason when status is "closed"',
      ]);
      expect(messages({ closeReason: 'valid' })).toEqual([
        'status: Give status "closed" when closeReason is given',
      ]);
      expect(messages({ status: 'open', closeReason: 'valid' })).toEqual([
        'status: Give status "closed" when closeReason is given',
      ]);
      expect(messages({ status: 'closed', closeReason: 'valid' })).toBeUndefined();
      expect(messages({ status: 'open', closeNote: 'Reopened' })).toBeUndefined();
      expect(messages({ closeNote: 'A note on an open incident' })).toBeUndefined();
    });

    it.each([
      'valid',
      'invalid_user_exempt',
      'invalid_data_mislabled',
      'invalid_destination_not_risk',
      'invalid_other',
    ])('accepts the close reason %s', (closeReason) => {
      expect(
        accepts('updateIncident', { incidentId: INCIDENT_ID, status: 'closed', closeReason })
      ).toBe(true);
    });

    it.each(['reason_unspecified', 'invalid_data_mislabeled'])(
      'refuses %s, which Cyberhaven does not accept as a close reason',
      (closeReason) => {
        expect(
          accepts('updateIncident', { incidentId: INCIDENT_ID, status: 'closed', closeReason })
        ).toBe(false);
      }
    );
  });

  describe('getUser', () => {
    it('reads the user by ID and returns the Cyberhaven response', async () => {
      const reply = { type: 'users', size: 1, resources: [USER] };
      respond(reply);

      await expect(run('getUser', { userId: USER_ID })).resolves.toEqual(reply);
      expect(actionCall()).toEqual({
        method: 'GET',
        url: `${API_URL}/v2/management/users/${USER_ID}`,
        data: undefined,
        params: undefined,
        headers: { Authorization: 'Bearer access-1' },
      });
    });

    it.each([400, 404])('fails with [%i] for a value that is not a user ID', async (status) => {
      respond(httpError(status, { errors: [{ code: 5, message: 'user not found' }] }));

      await expect(run('getUser', { userId: 'ana@example.com' })).rejects.toThrow(
        `[${status}] getUser: user not found`
      );
      expect(actionCall().url).toBe(`${API_URL}/v2/management/users/ana%40example.com`);
    });

    it('bounds the user ID', () => {
      expect(accepts('getUser', { userId: 'x'.repeat(256) })).toBe(true);
      expect(accepts('getUser', { userId: 'x'.repeat(257) })).toBe(false);
      expect(accepts('getUser', { userId: '' })).toBe(false);
      expect(accepts('getUser', { userId: '..' })).toBe(false);
    });
  });

  describe('connection test', () => {
    it('exchanges the API key and does not return the access token', async () => {
      respond({});

      const result = await Cyberhaven.test.handler(ctx);

      expect(mockRequest).toHaveBeenCalledTimes(1);
      expect(mockRequest.mock.calls[0][0]).toMatchObject({ method: 'POST', url: TOKEN_URL });
      expect(JSON.stringify(result)).not.toContain('access-1');
    });

    it('fails when Cyberhaven refuses the API key', async () => {
      mockRequest.mockRejectedValue(httpError(403, { errors: [{ code: 7, message: 'revoked' }] }));

      await expect(Cyberhaven.test.handler(ctx)).rejects.toThrow('[403] test: revoked');
    });
  });
});
