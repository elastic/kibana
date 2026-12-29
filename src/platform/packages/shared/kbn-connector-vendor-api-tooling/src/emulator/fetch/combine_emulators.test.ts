/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { combineEmulators, emulatorCredential } from './combine_emulators';
import { createEmulatorFetch } from './create_emulator_fetch';
import {
  GRAPH,
  TOKEN_URL,
  graphSpec,
  tenantSpec,
  fixture,
  bearer,
  createCombined,
} from './__fixtures__/vendor_specs';

describe('combineEmulators', () => {
  it('routes a request to the connector its credential names, with that connector’s fixtures', async () => {
    const { fetch, calls } = createCombined();

    const response = await fetch(`${GRAPH}/me`, bearer(emulatorCredential('one_drive')));

    expect(await response.json()).toEqual({ name: 'one_drive' });
    expect(calls).toEqual([
      expect.objectContaining({ operation: 'getMe', connector: 'one_drive', status: 200 }),
    ]);
  });

  it('routes untagged requests to the first connector whose specs match the URL', async () => {
    const { fetch, calls } = createCombined();

    expect(await (await fetch(`${GRAPH}/me`, bearer('any'))).json()).toEqual({ name: 'outlook' });
    expect((await fetch(`${GRAPH}/me/drive`, bearer('any'))).status).toBe(204);
    expect((await fetch('https://acme.tenant.example/api/tickets')).status).toBe(204);
    expect(calls.map(({ connector, operation }) => [connector, operation])).toEqual([
      ['outlook', 'getMe'],
      ['one_drive', 'getmedrive'],
      ['tenant', 'listTickets'],
    ]);
  });

  it('finds the credential in Basic auth, the query, the body and JWT assertions', async () => {
    const { fetch, calls } = createCombined();
    const basic = Buffer.from(`user:${emulatorCredential('one_drive')}`).toString('base64');
    const claims = Buffer.from(JSON.stringify({ iss: emulatorCredential('one_drive') })).toString(
      'base64url'
    );

    await fetch(`${GRAPH}/me`, { headers: { authorization: `Basic ${basic}` } });
    await fetch(`${GRAPH}/me?key=${emulatorCredential('one_drive')}`, bearer('any'));
    await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `grant_type=client_credentials&client_id=${emulatorCredential('one_drive')}`,
    });
    await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=eyJhbGciOiJSUzI1NiJ9.${claims}.signature`,
    });

    expect(calls.map(({ connector }) => connector)).toEqual([
      'one_drive',
      'one_drive',
      'one_drive',
      'one_drive',
    ]);
  });

  it('tags the tokens a tagged token request gets, so later requests reach the same connector', async () => {
    const { fetch, calls } = createCombined();

    const token = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `grant_type=client_credentials&client_id=${emulatorCredential('one_drive')}`,
    });
    const { access_token: accessToken } = await token.json();
    const response = await fetch(`${GRAPH}/me`, bearer(accessToken));

    expect(accessToken).toMatch(/^emulate-one_drive\./);
    expect(await response.json()).toEqual({ name: 'one_drive' });
    expect(calls.map(({ connector, token: isToken }) => [connector, isToken])).toEqual([
      ['one_drive', true],
      ['one_drive', undefined],
    ]);
  });

  it('tags tokens nested in the response, as Slack returns its user token', async () => {
    const { fetch } = combineEmulators({
      slack2: createEmulatorFetch({
        specs: [graphSpec('/me')],
        oauth: {
          tokenUrls: [
            {
              url: 'https://slack.example.com/api/oauth.v2.access',
              grants: [
                { grantType: 'client_credentials', accessTokenPath: 'authed_user.access_token' },
              ],
            },
          ],
        },
      }),
      one_drive: createEmulatorFetch({ specs: [graphSpec('/me/drive')] }),
    });

    const token = await fetch('https://slack.example.com/api/oauth.v2.access', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `grant_type=client_credentials&client_id=${emulatorCredential('slack2')}`,
    });

    expect((await token.json()).authed_user.access_token).toMatch(/^emulate-slack2\./);
  });

  it('tags the token where the grant puts it, whatever the field is called', async () => {
    const { fetch, calls } = combineEmulators({
      outlook: createEmulatorFetch({ specs: [graphSpec('/me')] }),
      one_drive: createEmulatorFetch({
        specs: [graphSpec('/me')],
        oauth: {
          tokenUrls: [
            {
              url: 'https://login.example.com/token',
              grants: [{ grantType: 'client_credentials', accessTokenPath: 'data.token' }],
            },
          ],
        },
      }),
    });

    const response = await fetch('https://login.example.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `grant_type=client_credentials&client_id=${emulatorCredential('one_drive')}`,
    });
    const { token } = (await response.json()).data;
    await fetch(`${GRAPH}/me`, bearer(token));

    expect(token).toMatch(/^emulate-one_drive\./);
    expect(calls.map(({ connector }) => connector)).toEqual(['one_drive', 'one_drive']);
  });

  it('tags each token at its own path when exchanges at one URL overlap', async () => {
    const { fetch } = combineEmulators({
      outlook: createEmulatorFetch({ specs: [graphSpec('/me')] }),
      one_drive: createEmulatorFetch({
        specs: [graphSpec('/me')],
        oauth: {
          tokenUrls: [
            {
              url: 'https://login.example.com/token',
              grants: [
                { grantType: 'client_credentials', accessTokenPath: 'app.token' },
                { grantType: 'refresh_token', accessTokenPath: 'user.token' },
              ],
            },
          ],
        },
      }),
    });
    const exchange = async (grant: string) => {
      const response = await fetch('https://login.example.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `${grant}&client_id=${emulatorCredential('one_drive')}`,
      });
      return response.json();
    };

    const [app, user] = await Promise.all([
      exchange('grant_type=client_credentials'),
      exchange('grant_type=refresh_token&refresh_token=issued'),
    ]);

    expect(app.app.token).toMatch(/^emulate-one_drive\./);
    expect(user.user.token).toMatch(/^emulate-one_drive\./);
  });

  it('leaves a response alone when a token request overlaps it', async () => {
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { fetch } = combineEmulators({
      outlook: createEmulatorFetch({
        specs: [graphSpec('/me/messages')],
        respond: async () => {
          await released;
          return { statusCode: 204, headers: { 'content-type': 'application/json' } };
        },
      }),
      one_drive: createEmulatorFetch({ specs: [graphSpec('/me/drive')] }),
    });

    const slow = fetch(`${GRAPH}/me`, bearer(emulatorCredential('outlook')));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const token = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `grant_type=client_credentials&client_id=${emulatorCredential('outlook')}`,
    });
    release();

    expect((await token.json()).access_token).toMatch(/^emulate-outlook\./);
    expect((await slow).status).toBe(204);
  });

  it('does not take a longer name for a shorter one', async () => {
    const { fetch, calls } = combineEmulators({
      sharepoint: createEmulatorFetch({ specs: [graphSpec('/sites')] }),
      'sharepoint-online': createEmulatorFetch({ specs: [graphSpec('/drives')] }),
    });

    await fetch(`${GRAPH}/me`, bearer(emulatorCredential('sharepoint-online')));
    await fetch(`${GRAPH}/me`, bearer('emulate-sharepoint-other'));

    expect(calls.map(({ connector }) => connector)).toEqual(['sharepoint-online', 'sharepoint']);
  });

  it('reports requests no connector matches to onCall, and only those', async () => {
    const onCall = jest.fn();
    const { fetch } = combineEmulators(
      {
        outlook: createEmulatorFetch({ specs: [graphSpec('/me/messages')] }),
        one_drive: createEmulatorFetch({ specs: [graphSpec('/me/drive')] }),
      },
      { onCall }
    );

    await fetch(`${GRAPH}/me`, bearer(emulatorCredential('outlook')));
    await fetch('https://unknown.example/path');

    expect(onCall.mock.calls).toEqual([
      [expect.objectContaining({ request: 'GET https://unknown.example/path', status: 404 })],
    ]);
  });

  it('answers 404 to requests no connector matches, and records them without a connector', async () => {
    const { fetch, calls } = createCombined();

    const response = await fetch('https://unknown.example/path');

    expect(response.status).toBe(404);
    expect((await response.json()).detail).toBe(
      "GET https://unknown.example/path: no connector's specs match the URL (connectors: outlook, one_drive, tenant)"
    );
    expect(calls).toEqual([
      {
        request: 'GET https://unknown.example/path',
        status: 404,
        requestViolations: [],
        responseViolations: [],
      },
    ]);
  });

  it('leaves unmatched requests to the emulator when it combines only one', async () => {
    const { fetch, calls } = combineEmulators({
      tenant: createEmulatorFetch({ specs: [tenantSpec] }),
    });

    expect((await fetch('https://unknown.example/path')).status).toBe(404);
    expect(calls).toEqual([expect.objectContaining({ connector: 'tenant', status: 404 })]);
  });

  it('resets one connector’s calls, or all of them', async () => {
    const combined = createCombined();
    const { fetch, calls } = combined;
    await fetch(`${GRAPH}/me`, bearer(emulatorCredential('outlook')));
    await fetch(`${GRAPH}/me`, bearer(emulatorCredential('one_drive')));
    await fetch('https://unknown.example/path');

    combined.reset('outlook');
    expect(calls.map(({ connector }) => connector)).toEqual(['one_drive', undefined]);

    await fetch(`${GRAPH}/me`, bearer(emulatorCredential('outlook')));
    expect(calls.map(({ connector }) => connector)).toEqual(['one_drive', undefined, 'outlook']);

    combined.reset();
    expect(calls).toEqual([]);
    expect(() => combined.reset('unknown')).toThrow('No emulator for connector unknown');
  });

  it('keeps captures on each connector’s latest calls, as its emulator does', async () => {
    const combined = combineEmulators({
      outlook: createEmulatorFetch({
        specs: [graphSpec('/me/messages')],
        fixtures: fixture('outlook'),
        capture: { maxCalls: 1 },
      }),
      tenant: createEmulatorFetch({ specs: [tenantSpec], capture: true }),
      one_drive: createEmulatorFetch({ specs: [graphSpec('/me/drive')] }),
    });
    const { fetch, calls } = combined;
    const captures = () =>
      calls.map(({ connector, captured }) => [connector, captured?.request.headers.authorization]);
    const tenant = 'https://acme.tenant.example/api/tickets';

    await fetch(`${GRAPH}/me`, bearer(emulatorCredential('outlook')));
    await fetch(tenant, bearer('t1'));
    await fetch(`${GRAPH}/me`, bearer(emulatorCredential('outlook')));
    await fetch(`${GRAPH}/me`, bearer(emulatorCredential('one_drive')));

    expect(captures()).toEqual([
      ['outlook', undefined],
      ['tenant', 'Bearer [redacted]'],
      ['outlook', 'Bearer [redacted]'],
      ['one_drive', undefined],
    ]);

    // Resetting one connector moves the other connectors' calls; their limits still apply.
    combined.reset('outlook');
    await fetch(`${GRAPH}/me`, bearer(emulatorCredential('outlook')));
    await fetch(`${GRAPH}/me`, bearer(emulatorCredential('outlook')));
    await fetch(tenant, bearer('t2'));

    expect(captures()).toEqual([
      ['tenant', 'Bearer [redacted]'],
      ['one_drive', undefined],
      ['outlook', undefined],
      ['outlook', 'Bearer [redacted]'],
      ['tenant', 'Bearer [redacted]'],
    ]);
  });

  it('lists each connector’s operations and rejected responses', () => {
    const { operations, rejectedResponses, answers } = combineEmulators({
      outlook: createEmulatorFetch({
        specs: [graphSpec('/me/messages')],
        fixtures: [{ operation: { method: 'get', path: '/missing' }, response: { status: 200 } }],
      }),
      tenant: createEmulatorFetch({ specs: [tenantSpec] }),
    });

    expect(operations.map(({ connector }) => connector)).toEqual(['outlook', 'outlook', 'tenant']);
    expect(rejectedResponses).toEqual([
      expect.objectContaining({
        source: 'fixture',
        operation: 'GET /missing',
        connector: 'outlook',
      }),
    ]);
    expect(answers('GET', new URL('https://acme.tenant.example/api/tickets'))).toBe(true);
    expect(answers('GET', new URL('https://unknown.example/'))).toBe(false);
  });

  describe('runtime fixtures', () => {
    const getMe = { method: 'GET', path: '/me' };
    const listTickets = { method: 'GET', path: '/tickets' };

    it('go to the one connector whose specs have the operation, and list with it', async () => {
      const { runtimeFixtures, fetch, calls } = createCombined();

      expect(runtimeFixtures.set([{ operation: listTickets, response: { status: 503 } }])).toEqual(
        []
      );

      expect((await fetch('https://acme.tenant.example/api/tickets')).status).toBe(503);
      expect(calls[0]).toMatchObject({ connector: 'tenant', responseSource: 'runtime-fixture' });
      expect(runtimeFixtures.list()).toEqual([
        { operation: listTickets, response: { status: 503 }, connector: 'tenant' },
      ]);
      expect(runtimeFixtures.list({ connector: 'outlook' })).toEqual([]);
    });

    it('need the connector when several connectors have the operation', async () => {
      const { runtimeFixtures, fetch } = createCombined();
      const runtime = { operation: getMe, response: { status: 200, body: { name: 'runtime' } } };

      expect(runtimeFixtures.set([runtime])).toEqual([
        {
          source: 'fixture',
          operation: 'GET /me',
          violations: [expect.objectContaining({ code: 'connector' })],
        },
      ]);
      expect(runtimeFixtures.set([runtime], { connector: 'outlook' })).toEqual([]);
      expect(runtimeFixtures.set([{ ...runtime, connector: 'one_drive' }])).toEqual([]);

      const outlook = await fetch(`${GRAPH}/me`, bearer(emulatorCredential('outlook')));
      expect(await outlook.json()).toEqual({ name: 'runtime' });
      expect(runtimeFixtures.list().map(({ connector }) => connector)).toEqual([
        'outlook',
        'one_drive',
      ]);
    });

    it('set none on any connector when one connector rejects a fixture', () => {
      const { runtimeFixtures } = createCombined();
      const earlier = { operation: listTickets, response: { status: 503 } };
      runtimeFixtures.set([earlier]);

      const rejected = runtimeFixtures.set([
        { operation: listTickets, response: { status: 429 } },
        { operation: getMe, connector: 'outlook', response: { status: 200, body: { name: 1 } } },
      ]);

      expect(rejected).toEqual([
        expect.objectContaining({ operation: 'GET /me', connector: 'outlook' }),
      ]);
      expect(runtimeFixtures.list()).toEqual([{ ...earlier, connector: 'tenant' }]);
    });

    it('keep where a sequence is when a later update is rejected', async () => {
      const { runtimeFixtures, fetch } = createCombined();
      const tickets = 'https://acme.tenant.example/api/tickets';
      runtimeFixtures.set([
        { operation: listTickets, responses: [{ status: 503 }, { status: 204 }] },
      ]);
      expect((await fetch(tickets)).status).toBe(503);

      const rejected = runtimeFixtures.set([
        { operation: listTickets, response: { status: 429 } },
        { operation: getMe, connector: 'outlook', response: { status: 200, body: { name: 1 } } },
      ]);

      expect(rejected).toHaveLength(1);
      expect((await fetch(tickets)).status).toBe(204);
    });

    it('reject operations no connector has, and unknown connectors', () => {
      const { runtimeFixtures } = createCombined();

      expect(
        runtimeFixtures
          .set([
            { operation: { method: 'GET', path: '/teams' }, response: { status: 200 } },
            { operation: listTickets, connector: 'zendesk', response: { status: 200 } },
          ])
          .map(({ violations }) => violations[0].code)
      ).toEqual(['operation', 'connector']);
    });

    it('are cleared and reset per connector', () => {
      const { runtimeFixtures, reset } = createCombined();
      runtimeFixtures.set([{ operation: listTickets, response: { status: 503 } }]);
      runtimeFixtures.set([{ operation: getMe, response: { status: 200, body: {} } }], {
        connector: 'outlook',
      });

      runtimeFixtures.clear({ connector: 'tenant' });
      expect(runtimeFixtures.list().map(({ connector }) => connector)).toEqual(['outlook']);

      reset('outlook');
      expect(runtimeFixtures.list()).toEqual([]);
    });
  });

  it('describes an operation of a connector, or of the first that has it', () => {
    const { describeOperation } = createCombined();

    expect(describeOperation('getMe')).toMatchObject({ id: 'getMe', connector: 'outlook' });
    expect(describeOperation('getMe', { connector: 'one_drive' })).toMatchObject({
      connector: 'one_drive',
    });
    expect(describeOperation('getmedrive', { connector: 'outlook' })).toBeUndefined();
  });

  it('refuses connector names a credential cannot carry', () => {
    expect(() =>
      combineEmulators({ '.outlook': createEmulatorFetch({ specs: [tenantSpec] }) })
    ).toThrow('Connector names must be lowercase letters, digits, _ and -');
    expect(() => combineEmulators({})).toThrow('combineEmulators needs at least one emulator');
  });
});
