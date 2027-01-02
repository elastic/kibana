/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AuthTypeDef } from '../../connector_spec';
import { generateSecretsSchemaFromSpec } from '../../lib/generate_secrets_schema_from_spec';
import { getSchemaForAuthType } from '../../lib/get_schema_for_auth_type';
import { Glpi } from './glpi';
import { httpError, makeCtx, run } from './test_helpers';

const TICKETS_URL = 'https://glpi.example.com/api.php/v2/Assistance/Ticket';
const created = { id: 42, href: '/Assistance/Ticket/42' };
const page = (range: string, data: unknown[] = []) =>
  jest.fn().mockResolvedValue({ status: 200, data, headers: { 'content-range': range } });

describe('GLPI connector spec', () => {
  it('offers its seven actions to agents, and marks those that change a ticket', () => {
    expect(
      Object.entries(Glpi.actions).map(([name, { scope, isTool }]) => [name, scope, isTool])
    ).toEqual([
      ['searchTickets', 'read', true],
      ['getTicket', 'read', true],
      ['createTicket', 'write', true],
      ['updateTicket', 'destroy', true],
      ['addFollowup', 'write', true],
      ['addSolution', 'destroy', true],
      ['getTicketTimeline', 'read', true],
    ]);
  });

  it.each([
    [{}, 'is_deleted==false'],
    [{ status: [1, 2] }, 'is_deleted==false;status.id=in=(1,2)'],
    [{ externalId: 'alert-0001' }, 'is_deleted==false;external_id=="alert-0001"'],
    [
      { status: [1, 2, 3, 4, 5, 10], externalId: 'alert-0001' },
      'is_deleted==false;status.id=in=(1,2,3,4,5,10);external_id=="alert-0001"',
    ],
    [{ titleContains: 'login (a;b), c' }, 'is_deleted==false;name=ilike="*login (a;b), c*"'],
    [
      { status: [4], externalId: 'a', titleContains: 'b' },
      'is_deleted==false;status.id=in=(4);external_id=="a";name=ilike="*b*"',
    ],
  ])('searches with %j', async (input, filter) => {
    const request = page('0-0/1', [{ id: 42 }]);
    await expect(run('searchTickets', request, input)).resolves.toEqual({
      total: 1,
      tickets: [{ id: 42 }],
    });
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'GET',
          url: TICKETS_URL,
          params: { filter, sort: 'id:desc', start: 0, limit: 20 },
          maxRedirects: 0,
        },
      ],
    ]);
  });

  it.each([
    ['20-39/45', 45],
    ['0--1/0', 0],
    ['100-9/10', 10],
  ])('reads the total of the page %s', async (range, total) => {
    const request = page(range);
    await expect(run('searchTickets', request, { start: 20, limit: 20 })).resolves.toMatchObject({
      total,
    });
    expect(request.mock.calls[0][0].params).toMatchObject({ start: 20, limit: 20 });
  });

  const everyField = {
    title: 'Suspicious login',
    description: 'See the alert',
    type: 1,
    categoryId: 3,
    urgency: 4,
    impact: 2,
    externalId: 'alert-0001',
  };
  const everyGlpiField = {
    name: 'Suspicious login',
    content: 'See the alert',
    type: 1,
    category: { id: 3 },
    urgency: 4,
    impact: 2,
    external_id: 'alert-0001',
  };

  it.each([
    ['createTicket', everyField, 'POST', '', everyGlpiField],
    [
      'createTicket',
      { title: 'Suspicious login', description: 'See the alert' },
      'POST',
      '',
      { name: 'Suspicious login', content: 'See the alert' },
    ],
    ['updateTicket', { ticketId: 42, status: 5 }, 'PATCH', '/42', { status: { id: 5 } }],
    [
      'updateTicket',
      { ticketId: 42, status: 2, ...everyField },
      'PATCH',
      '/42',
      { ...everyGlpiField, status: { id: 2 } },
    ],
    [
      'addFollowup',
      { ticketId: 42, content: 'Checked' },
      'POST',
      '/42/Timeline/Followup',
      { content: 'Checked' },
    ],
    [
      'addFollowup',
      { ticketId: 42, content: 'Checked', isPrivate: true },
      'POST',
      '/42/Timeline/Followup',
      { content: 'Checked', is_private: true },
    ],
    [
      'addSolution',
      { ticketId: 42, content: 'Reset' },
      'POST',
      '/42/Timeline/Solution',
      { content: 'Reset' },
    ],
  ])('%s sends only what %j asks for', async (name, input, method, path, body) => {
    const request = jest.fn().mockResolvedValue({ status: 200, data: created });
    await expect(run(name, request, input)).resolves.toEqual(created);
    expect(request).toHaveBeenCalledTimes(1);
    const [{ data, ...rest }] = request.mock.calls[0];
    expect(rest).toEqual({ method, url: `${TICKETS_URL}${path}`, maxRedirects: 0 });
    // The body as it is sent: undefined fields must not reach GLPI.
    expect(JSON.parse(JSON.stringify(data))).toStrictEqual(body);
  });

  it('gets one ticket', async () => {
    const request = jest
      .fn()
      .mockResolvedValue({ status: 200, data: { id: 42, is_deleted: false } });
    await expect(run('getTicket', request, { ticketId: 42 })).resolves.toEqual({
      id: 42,
      is_deleted: false,
    });
    expect(request.mock.calls).toEqual([
      [{ method: 'GET', url: `${TICKETS_URL}/42`, maxRedirects: 0 }],
    ]);
  });

  it('gets the timeline of a ticket', async () => {
    const timeline = [{ type: 'Followup', item: { id: 9, content: 'Checked', is_private: false } }];
    const request = jest.fn().mockResolvedValue({ status: 200, data: timeline });
    await expect(run('getTicketTimeline', request, { ticketId: 42 })).resolves.toEqual(timeline);
    expect(request.mock.calls).toEqual([
      [{ method: 'GET', url: `${TICKETS_URL}/42/Timeline`, maxRedirects: 0 }],
    ]);
  });

  it('tests the connection by reading one ticket, and fails when GLPI refuses', async () => {
    const request = page('0-0/45', [{ id: 1 }]);
    await expect(Glpi.test.handler(makeCtx(request))).resolves.toEqual({});
    expect(request.mock.calls).toEqual([
      [{ method: 'GET', url: TICKETS_URL, params: { limit: 1 }, maxRedirects: 0 }],
    ]);
    const refused = httpError(403, { title: "You don't have permission to perform this action." });
    await expect(Glpi.test.handler(makeCtx(jest.fn().mockRejectedValue(refused)))).rejects.toThrow(
      /don't have permission/
    );
  });

  describe('authentication', () => {
    const secrets = {
      authType: 'oauth_password',
      tokenUrl: 'https://glpi.example.com/api.php/token',
      username: 'kibana',
      password: 'password',
      clientId: 'client',
      clientSecret: 'client-secret',
    };
    const schema = generateSecretsSchemaFromSpec(Glpi.auth);

    it('asks for the api scope', () => {
      expect(schema.parse(secrets)).toMatchObject({ clientSecret: 'client-secret', scope: 'api' });
    });
    it.each(['tokenUrl', 'username', 'password', 'clientId', 'clientSecret'])(
      'requires %s',
      (field) => {
        expect(schema.safeParse({ ...secrets, [field]: undefined }).success).toBe(false);
        expect(schema.safeParse({ ...secrets, [field]: '' }).success).toBe(false);
      }
    );
    it('shows the client secret and hides the scope', () => {
      const { shape } = getSchemaForAuthType(Glpi.auth?.types[0] as AuthTypeDef).schema;
      expect(shape.clientSecret.meta()).toMatchObject({ hidden: false, sensitive: true });
      expect(shape.scope.meta()).toMatchObject({ hidden: true });
    });
  });
});
