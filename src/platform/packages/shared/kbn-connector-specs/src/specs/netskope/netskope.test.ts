/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Netskope } from './netskope';
import { ctx, httpError, mockClient, run, TENANT } from './test_helpers';

const READ_TOOLS = ['listAlerts', 'listIncidents', 'listEvents', 'listUrlLists', 'listScimUsers'];
const NOT_TOOLS = [
  'updateIncident',
  'appendToUrlList',
  'updateUrlList',
  'deployUrlLists',
  'deleteUrlList',
  'updateScimGroupMembership',
];

const parseConfig = (tenantUrl: string) => Netskope.schema?.safeParse({ tenantUrl });
/** A valid tenant URL of the given total length. */
const tenantOfLength = (length: number) =>
  `https://${'a'.repeat(length - 'https://.goskope.com'.length)}.goskope.com`;

describe('Netskope', () => {
  it('has the expected metadata, tools and scopes', () => {
    expect(Netskope.metadata).toMatchObject({
      id: '.netskope',
      displayName: 'Netskope',
      minimumLicense: 'enterprise',
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
    expect(Object.keys(Netskope.actions).sort()).toEqual([...READ_TOOLS, ...NOT_TOOLS].sort());
    for (const name of READ_TOOLS)
      expect(Netskope.actions[name]).toMatchObject({ isTool: true, scope: 'read' });
    for (const name of NOT_TOOLS) expect(Netskope.actions[name].isTool).toBe(false);
    expect(Netskope.actions.appendToUrlList.scope).toBe('write');
  });

  it('sends the API token in the Netskope-Api-Token header', () => {
    expect(Netskope.auth?.types[0]).toMatchObject({
      type: 'api_key_header',
      defaults: { headerField: 'Netskope-Api-Token' },
    });
  });

  describe('tenant URL', () => {
    it.each([TENANT, `${TENANT}/`, 'https://acme.eu.goskope.com'])('accepts %s', (url) => {
      expect(parseConfig(url)?.success).toBe(true);
    });

    it('accepts a tenant URL of 2048 characters and refuses 2049', () => {
      expect(parseConfig(tenantOfLength(2048))?.success).toBe(true);
      expect(parseConfig(tenantOfLength(2049))?.error?.issues[0].message).toBe(
        'Too big: expected string to have <=2048 characters'
      );
    });

    it.each([
      ['http', 'http://acme.goskope.com'],
      ['another domain', 'https://acme.example.com'],
      ['a lookalike domain', 'https://acme.goskope.com.example.com'],
      ['the bare domain', 'https://goskope.com'],
      ['a path', 'https://acme.goskope.com/api/v2'],
      ['a query', 'https://acme.goskope.com/?x=1'],
      ['user info', 'https://user:pass@acme.goskope.com'],
      ['localhost', 'https://localhost'],
      ['a loopback address', 'https://127.0.0.1'],
      ['text that is not a URL', 'acme.goskope.com'],
    ])('refuses %s', (_why, url) => {
      const parsed = parseConfig(url);
      expect(parsed?.success).toBe(false);
    });

    it('names the rule in the error', () => {
      const parsed = parseConfig('http://acme.goskope.com');
      expect(parsed?.error?.issues[0].message).toBe(
        'The tenant URL must look like https://yourtenant.goskope.com: https, a goskope.com host and no path.'
      );
    });
  });

  describe('connection test', () => {
    it('is enabled and reads the URL list names on the tenant', async () => {
      expect(Netskope.test?.enabled).toBe(true);
      mockClient.get.mockResolvedValueOnce({ data: [{ name: 'a' }, { name: 'b' }] });
      const result = await Netskope.test?.handler(ctx);
      expect(mockClient.get).toHaveBeenCalledWith(`${TENANT}/api/v2/policy/urllist`, {
        params: { field: 'name' },
      });
      expect(result).toEqual({ message: 'Connected to Netskope (2 URL lists)' });
    });

    it('fails when the answer is not a list, for example an HTML login page', async () => {
      mockClient.get.mockResolvedValueOnce({ data: '<html>Sign in</html>' });
      await expect(Netskope.test?.handler(ctx)).rejects.toThrow(
        'Netskope answered the connection test without a list of URL lists; check the tenant URL'
      );
    });

    it('fails with the platform error of a refused token', async () => {
      mockClient.get.mockRejectedValueOnce(httpError(403));
      await expect(Netskope.test?.handler(ctx)).rejects.toThrow('status code 403');
    });
  });

  describe('vendor errors', () => {
    it('throws an HTTP error with the action, the status and the Netskope message', async () => {
      mockClient.patch.mockRejectedValueOnce(
        httpError(400, { status: 'error', message: 'Invalid old_value for incident' })
      );
      const error = await run('updateIncident', {
        incidentId: 'inc-1',
        field: 'status',
        oldValue: 'resolved',
        newValue: 'in_progress',
        user: 'analyst@example.com',
      }).catch((caught) => caught);
      expect(error.message).toBe(
        'Netskope updateIncident failed (status 400): Invalid old_value for incident'
      );
      expect(error.response).toEqual({ status: 400, headers: {} });
    });

    it('reads the result of an incidents answer with ok 0', async () => {
      mockClient.patch.mockRejectedValueOnce(
        httpError(400, { ok: 0, result: 'user attribute cannot be empty' })
      );
      await expect(
        run('updateIncident', {
          incidentId: 'inc-1',
          field: 'status',
          oldValue: 'new',
          newValue: 'in_progress',
          user: 'analyst@example.com',
        })
      ).rejects.toThrow(
        new Error('Netskope updateIncident failed (status 400): user attribute cannot be empty')
      );
    });

    it.each(['text', 'object'])(
      'reads status.message of the 404 for a wrong oldValue, sent as %s',
      async (form) => {
        const message =
          'Unable to find corresponding incidents for TRID: 1700000000.abc, tenant_id: 1000, changed_field: status, new_value: in_progress, old_values: [resolved]';
        const body = {
          ExplainOnly: false,
          result: [],
          status: { count: 0, execution: 'FAILED', message, query: '', reason: 'U00' },
        };
        mockClient.patch.mockRejectedValueOnce(
          httpError(404, form === 'text' ? JSON.stringify(body) : body)
        );
        await expect(
          run('updateIncident', {
            incidentId: 'inc-1',
            field: 'status',
            oldValue: 'resolved',
            newValue: 'in_progress',
            user: 'analyst@example.com',
          })
        ).rejects.toThrow(new Error(`Netskope updateIncident failed (status 404): ${message}`));
      }
    );

    describe('the live 404 body for a wrong oldValue, which is not valid JSON as a whole', () => {
      const message =
        'Unable to find corresponding incidents for TRID: 1700000000.0123456789abcdef0123456789abcdef, tenant_id: 1000, changed_field: status, new_value: in_progress, old_values: [resolved]';
      const liveBody = `{"ExplainOnly":false,"result":[],"status":{"count":0,"execution":"FAILED","message":"${message}","query":"","reason":"U00","request_id":"r-1"}}`;
      const padded = liveBody.replace('"r-1"', `"${'r'.repeat(600)}"`);

      it.each([
        ['cut at 300 characters', liveBody.slice(0, 300)],
        ['cut at 600 characters', padded.slice(0, 600)],
        ['with a prefix', `Error 404: ${liveBody}`],
        ['with trailing text', `${liveBody}\n<!-- trace -->`],
      ])('reads status.message from the text %s', async (_, body) => {
        mockClient.patch.mockRejectedValueOnce(httpError(404, body));
        await expect(
          run('updateIncident', {
            incidentId: 'inc-1',
            field: 'status',
            oldValue: 'resolved',
            newValue: 'in_progress',
            user: 'analyst@example.com',
          })
        ).rejects.toThrow(new Error(`Netskope updateIncident failed (status 404): ${message}`));
      });

      it('prefers status.message, undoes JSON escapes and keeps 300 characters', async () => {
        const body = `{"message":"outer","status":{"message":"Caf\\u00e9 \\"x\\"\\n${'y'.repeat(
          400
        )}"}} trailing`;
        mockClient.get.mockRejectedValueOnce(httpError(404, body));
        await expect(run('listAlerts', {})).rejects.toThrow(
          new Error(
            `Netskope listAlerts failed (status 404): ${`Café "x" ${'y'.repeat(400)}`.slice(0, 300)}`
          )
        );
      });

      describe('reads the message whatever shape the error arrives in', () => {
        const fullBody = liveBody.replace('"r-1"', `"${'r'.repeat(446 - liveBody.length)}"`);
        const expected = new Error(`Netskope updateIncident failed (status 404): ${message}`);
        const update = () =>
          run('updateIncident', {
            incidentId: 'inc-1',
            field: 'status',
            oldValue: 'resolved',
            newValue: 'in_progress',
            user: 'analyst@example.com',
          });

        it('reads an object body shaped like the live answer', async () => {
          mockClient.patch.mockRejectedValueOnce(httpError(404, JSON.parse(fullBody)));
          await expect(update()).rejects.toThrow(expected);
        });

        it.each([
          ['cut at 300 characters', fullBody.slice(0, 300)],
          ['of 443 characters', fullBody],
          ['with an invalid tail', `${fullBody.slice(0, -2)},"x":}}`],
        ])('reads the error text %s when the response has no body', async (_, text) => {
          mockClient.patch.mockRejectedValueOnce(
            Object.assign(new Error(text), { response: { status: 404, headers: {} } })
          );
          await expect(update()).rejects.toThrow(expected);
        });

        it('reads a text body of 443 characters', async () => {
          mockClient.patch.mockRejectedValueOnce(httpError(404, fullBody));
          await expect(update()).rejects.toThrow(expected);
        });

        it.each([
          ['Buffer', Buffer.from(fullBody)],
          ['Uint8Array', new TextEncoder().encode(fullBody.slice(0, 300))],
        ])('decodes a %s body', async (_, body) => {
          mockClient.patch.mockRejectedValueOnce(httpError(404, body));
          await expect(update()).rejects.toThrow(expected);
        });

        it('reads status.message of an object body under an unexpected key', async () => {
          mockClient.get.mockRejectedValueOnce(
            httpError(404, { data: { status: { message: 'Unable to find the alert' } } })
          );
          await expect(run('listAlerts', {})).rejects.toThrow(
            new Error('Netskope listAlerts failed (status 404): Unable to find the alert')
          );
        });

        it.each([
          ['an object', { code: 'E1', detail: 'd'.repeat(400) }],
          ['a text', JSON.stringify({ code: 'E1', detail: 'd'.repeat(400) })],
        ])('keeps 300 characters of %s body with no message', async (_, body) => {
          mockClient.get.mockRejectedValueOnce(httpError(500, body));
          await expect(run('listAlerts', {})).rejects.toThrow(
            new Error(
              `Netskope listAlerts failed (status 500): ${`{"code":"E1","detail":"${'d'.repeat(
                400
              )}"}`.slice(0, 300)}`
            )
          );
        });
      });
    });

    it.each([
      [401, { message: 'Unauthorized' }, 'Unauthorized'],
      [
        403,
        { errors: [{ message: 'Insufficient privileges' }, 'scope'] },
        'Insufficient privileges; scope',
      ],
      [404, { error: 'Not Found' }, 'Not Found'],
      [502, '<html>\n  Bad gateway\n</html>', '<html> Bad gateway </html>'],
      [500, { code: 'E1' }, '{"code":"E1"}'],
      [
        400,
        'Error: {"ok":0,"result":"user attribute cannot be empty"}',
        'user attribute cannot be empty',
      ],
      [400, '', 'Request failed with status code 400'],
      [400, {}, 'Request failed with status code 400'],
    ])('reads the message of a %s answer with body %j', async (status, body, detail) => {
      mockClient.get.mockRejectedValueOnce(httpError(status, body));
      await expect(run('listAlerts', {})).rejects.toThrow(
        new Error(`Netskope listAlerts failed (status ${status}): ${detail}`)
      );
    });

    it('keeps at most 300 characters of the Netskope message', async () => {
      mockClient.get.mockRejectedValueOnce(httpError(400, { message: 'x'.repeat(1000) }));
      await expect(run('listAlerts', {})).rejects.toThrow(
        new Error(`Netskope listAlerts failed (status 400): ${'x'.repeat(300)}`)
      );
    });

    it('keeps the status and Retry-After header of a 429 for the platform retry', async () => {
      const rateLimited = httpError(429, { message: 'API rate limit exceeded' });
      rateLimited.response.headers = { 'retry-after': '1' };
      mockClient.get.mockRejectedValueOnce(rateLimited);
      const error = await run('listAlerts', {}).catch((caught) => caught);
      expect(error.message).toBe(
        'Netskope listAlerts failed (status 429): API rate limit exceeded'
      );
      expect(error.response).toEqual({ status: 429, headers: { 'retry-after': '1' } });
      expect(mockClient.get).toHaveBeenCalledTimes(1);
    });

    it('throws an error without an HTTP response unchanged', async () => {
      const networkError = new Error('socket hang up');
      mockClient.get.mockRejectedValueOnce(networkError);
      await expect(run('listAlerts', {})).rejects.toBe(networkError);
    });
  });
});
