/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { CLOSED_STATUS_GUID } from './types';
import { EasyVistaServiceManager } from './easyvista_service_manager';
import { API, CONFIG, httpError, makeCtx, run, sentUrl } from './test_helpers';

const GUID = '16B692A5-0F35-4153-B0E1-0F2E0155365D';
const ticketNumber = 'I161019_000003';
const href = `${API}/requests/${ticketNumber}`;
const query = (url: URL) => Object.fromEntries(url.searchParams);

describe('EasyVista connector spec', () => {
  it('declares who can run what', () => {
    const rows = Object.entries(EasyVistaServiceManager.actions).map(
      ([name, { isTool, scope }]) => [name, isTool, scope]
    );
    expect(rows).toEqual([
      ['searchTickets', true, 'read'],
      ['getTicket', true, 'read'],
      ['listCatalogEntries', true, 'read'],
      ['createTicket', true, 'write'],
      ['updateTicket', true, 'destroy'],
      ['createTicketAction', true, 'write'],
      ['closeTicket', false, 'destroy'],
    ]);
    expect(EasyVistaServiceManager.metadata).toMatchObject({
      id: '.easyvista_service_manager',
      displayName: 'EasyVista Service Manager',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['workflows', 'agentBuilder'],
    });
    expect(EasyVistaServiceManager.validateUrls).toEqual({ fields: ['url'] });
  });

  it.each([
    [{ url: 'https://ev.example.com', accountId: '50004' }, true],
    [{ url: 'https://ev.example.com:8443', accountId: '00042' }, true],
    [{ url: 'https://ev.example.com', accountId: '../50004' }, false],
    [{ url: 'https://ev.example.com' }, false],
    [{ url: 'https://ev.example.com', accountId: '50004', account: '50004' }, false],
  ])('checks the configuration %j', (config, accepted) => {
    expect(EasyVistaServiceManager.schema?.safeParse(config).success).toBe(accepted);
  });

  it.each([
    [{ url: 'http://ev.example.com', accountId: '50004' }, 'Use an https:// URL.'],
    [{ url: 'https://ev.example.com', accountId: 'acme' }, 'Use digits only.'],
  ])('says what is wrong with the configuration %j', (config, expected) => {
    const result = EasyVistaServiceManager.schema?.safeParse(config);
    expect(result?.error?.issues.map(({ message }) => message)).toEqual([expected]);
  });

  it('searches tickets and returns the answer unchanged', async () => {
    const page = {
      record_count: '1',
      total_record_count: '9',
      records: [{ RFC_NUMBER: ticketNumber }],
      '@next': `${API}/requests?offset=1`,
    };
    const { ctx, calls } = makeCtx(() => page);
    const input = {
      search: 'recipient.last_name:"Smith & Co, IT",end_date_ut:"is_null"',
      fields: 'rfc_number,title',
      sort: 'submit_date_ut desc',
      maxRows: 1,
      offset: 1,
    };
    await expect(
      run(EasyVistaServiceManager.actions, 'searchTickets', ctx, input)
    ).resolves.toEqual(page);
    expect(calls).toHaveLength(1);
    const url = sentUrl(calls[0]);
    expect([calls[0].method, url.pathname]).toEqual(['GET', '/api/v1/50004/requests']);
    expect(query(url)).toEqual({
      search: input.search,
      fields: 'rfc_number,title',
      sort: 'submit_date_ut desc',
      max_rows: '1',
      offset: '1',
    });
    expect(url.search).toContain('sort=submit_date_ut+desc');
  });

  it('sends only the row limit when nothing else is given', async () => {
    const { ctx, calls } = makeCtx(() => ({ records: [] }));
    await run(EasyVistaServiceManager.actions, 'searchTickets', ctx, {});
    expect(query(sentUrl(calls[0]))).toEqual({ max_rows: '25' });
  });

  it('gets one ticket', async () => {
    const ticket = {
      RFC_NUMBER: ticketNumber,
      END_DATE_UT: '',
      DESCRIPTION: { HREF: `${API}/requests/description/${ticketNumber}` },
    };
    const { ctx, calls } = makeCtx(() => ticket);
    await expect(
      run(EasyVistaServiceManager.actions, 'getTicket', ctx, { ticketNumber })
    ).resolves.toEqual(ticket);
    expect(calls.map((call) => [call.method, sentUrl(call).href])).toEqual([['GET', href]]);
  });

  it('gets only the requested fields of a ticket', async () => {
    const { ctx, calls } = makeCtx(() => ({ RFC_NUMBER: ticketNumber }));
    await run(EasyVistaServiceManager.actions, 'getTicket', ctx, {
      ticketNumber,
      fields: 'urgency_id,external_reference',
    });
    const url = sentUrl(calls[0]);
    expect([calls.length, url.pathname]).toEqual([1, `/api/v1/50004/requests/${ticketNumber}`]);
    expect(query(url)).toEqual({ fields: 'urgency_id,external_reference' });
  });

  it('finds catalog entries by title and asks for their GUID', async () => {
    const { ctx, calls } = makeCtx(() => ({ records: [] }));
    await run(EasyVistaServiceManager.actions, 'listCatalogEntries', ctx, {
      text: 'VPN & Wi-Fi',
      language: 'fr',
      offset: 25,
    });
    const url = sentUrl(calls[0]);
    expect([calls.length, calls[0].method, url.pathname]).toEqual([
      1,
      'GET',
      '/api/v1/50004/catalog-requests',
    ]);
    expect(query(url)).toEqual({
      search: 'title_fr~"*VPN & Wi-Fi*"',
      fields: 'catalog_guid,code,catalog_request_path,title_fr',
      max_rows: '25',
      offset: '25',
    });
  });

  const writes: Array<[string, string, Record<string, unknown>, string, string, unknown]> = [
    [
      'a full ticket',
      'createTicket',
      {
        catalogGuid: `{${GUID}}`,
        title: 'Alert',
        description: 'Text',
        urgencyId: 2,
        impactId: 3,
        requestorEmail: 'a@example.com',
        recipientEmail: 'b@example.com',
        externalReference: 'alert-123',
      },
      'POST',
      `${API}/requests`,
      {
        requests: [
          {
            catalog_guid: GUID,
            title: 'Alert',
            description: 'Text',
            urgency_id: 2,
            impact_id: 3,
            requestor_mail: 'a@example.com',
            recipient_mail: 'b@example.com',
            external_reference: 'alert-123',
          },
        ],
      },
    ],
    [
      'a ticket with custom fields',
      'createTicket',
      { catalogCode: '46', title: 'Alert', customFields: { e_host: 'host-1', E_SCORE: '73' } },
      'POST',
      `${API}/requests`,
      { requests: [{ catalog_code: '46', title: 'Alert', e_host: 'host-1', E_SCORE: '73' }] },
    ],
    [
      'a ticket from a catalog code',
      'createTicket',
      { catalogCode: '46' },
      'POST',
      `${API}/requests`,
      { requests: [{ catalog_code: '46' }] },
    ],
    [
      'a replaced description',
      'updateTicket',
      { ticketNumber, description: 'New' },
      'PUT',
      href,
      { description: 'New' },
    ],
    [
      'an appended description',
      'updateTicket',
      { ticketNumber, description: 'More', appendDescription: true },
      'PUT',
      `${href}?append=true`,
      { description: 'More' },
    ],
    [
      'other fields',
      'updateTicket',
      { ticketNumber, urgencyId: 1, impactId: 2, externalReference: 'alert-123' },
      'PUT',
      href,
      { urgency_id: 1, impact_id: 2, external_reference: 'alert-123' },
    ],
    [
      'custom fields and an urgency',
      'updateTicket',
      { ticketNumber, urgencyId: 1, customFields: { e_host: 'host-1' } },
      'PUT',
      href,
      { urgency_id: 1, e_host: 'host-1' },
    ],
    [
      'the default closure',
      'closeTicket',
      { ticketNumber },
      'PUT',
      `${href}/close`,
      { STATUS_GUID: CLOSED_STATUS_GUID },
    ],
    [
      'a commented closure',
      'closeTicket',
      { ticketNumber, comment: 'Done', statusGuid: `{${GUID}}` },
      'PUT',
      `${href}/close`,
      { STATUS_GUID: GUID, COMMENT: 'Done' },
    ],
  ];
  it.each(writes)('sends %s with %s', async (_label, action, input, method, url, body) => {
    const { ctx, calls } = makeCtx(() => ({ HREF: href }));
    await expect(run(EasyVistaServiceManager.actions, action, ctx, input)).resolves.toEqual({
      ticketNumber,
      href,
    });
    expect(
      calls.map((call) => [call.method, sentUrl(call).href, JSON.parse(JSON.stringify(call.data))])
    ).toEqual([[method, url, body]]);
  });

  it.each([
    [
      { actionTypeId: 17, groupId: 12 },
      { action_type_id: '17', group_id: 12 },
    ],
    [
      { actionTypeName: 'Analysis', groupName: 'SOC', description: 'Check host-1' },
      { action_type_name: 'Analysis', group_name: 'SOC', description: 'Check host-1' },
    ],
  ])('creates an action from %j', async (input, action) => {
    const actionHref = `${API}/actions/I191213_000001`;
    const { ctx, calls } = makeCtx(() => ({ HREF: actionHref }), CONFIG, 201);
    await expect(
      run(EasyVistaServiceManager.actions, 'createTicketAction', ctx, { ticketNumber, ...input })
    ).resolves.toEqual({ ticketNumber, href: actionHref });
    expect(
      calls.map((call) => [call.method, sentUrl(call).href, JSON.parse(JSON.stringify(call.data))])
    ).toEqual([['POST', `${href}/actions`, { action }]]);
  });

  it('confirms an action that EasyVista created without giving its link', async () => {
    const { ctx } = makeCtx(() => '', CONFIG, 201);
    await expect(
      run(EasyVistaServiceManager.actions, 'createTicketAction', ctx, {
        ticketNumber,
        actionTypeId: 17,
        groupId: 12,
      })
    ).resolves.toEqual({ ticketNumber });
  });

  it('refuses a blank description and sends nothing', async () => {
    const { ctx, calls } = makeCtx(() => ({ HREF: href }));
    await expect(
      run(EasyVistaServiceManager.actions, 'updateTicket', ctx, { ticketNumber, description: '\n' })
    ).rejects.toThrow('Give some text, or leave this field out.');
    expect(calls).toEqual([]);
  });

  it('tests the connection with one small read', async () => {
    const { ctx, calls } = makeCtx(() => ({ records: [] }));
    await expect(EasyVistaServiceManager.test?.handler(ctx)).resolves.toEqual({});
    expect(calls.map((call) => [call.method, sentUrl(call).href])).toEqual([
      ['GET', `${API}/requests?max_rows=1&fields=rfc_number`],
    ]);
    const refused = makeCtx(() => {
      throw httpError(401, { error: 'Invalid Login / Password' });
    });
    await expect(EasyVistaServiceManager.test?.handler(refused.ctx)).rejects.toThrow(
      /Invalid Login/
    );
  });
});
