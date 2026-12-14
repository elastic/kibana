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
      expect(result).toEqual({ message: 'Connected to Netskope' });
    });

    it('fails with the platform error of a refused token', async () => {
      mockClient.get.mockRejectedValueOnce(httpError(403));
      await expect(Netskope.test?.handler(ctx)).rejects.toThrow('status code 403');
    });
  });

  describe('vendor errors', () => {
    const update = () =>
      run('updateIncident', {
        incidentId: 'inc-1',
        field: 'status',
        oldValue: 'resolved',
        newValue: 'in_progress',
        user: 'analyst@example.com',
      });

    it('adds the action, the status and the Netskope message to the same error', async () => {
      const failure = httpError(400, {
        status: 'error',
        message: 'Invalid old_value for incident',
      });
      mockClient.patch.mockRejectedValueOnce(failure);
      const error = await update().catch((caught) => caught);
      expect(error).toBe(failure);
      expect(error.message).toBe(
        'Netskope updateIncident failed (status 400): Invalid old_value for incident'
      );
      expect(error.response).toEqual({
        status: 400,
        data: { status: 'error', message: 'Invalid old_value for incident' },
        headers: {},
      });
    });

    it.each([
      [
        'result of an incidents answer with ok 0',
        { ok: 0, result: 'user attribute cannot be empty' },
        'user attribute cannot be empty',
      ],
      [
        'status.message of an object body',
        { result: [], status: { message: 'No incidents found' } },
        'No incidents found',
      ],
      ['text of a text body', '<html>Bad gateway</html>', '<html>Bad gateway</html>'],
      ['error text of an empty body', {}, 'Request failed with status code 400'],
    ])('reads the %s', async (_, body, detail) => {
      mockClient.get.mockRejectedValueOnce(httpError(400, body));
      await expect(run('listAlerts', {})).rejects.toThrow(
        new Error(`Netskope listAlerts failed (status 400): ${detail}`)
      );
    });

    describe('the live 404 for a wrong oldValue, which arrives as JSON text in the error message', () => {
      const message =
        'Unable to find corresponding incidents for TRID: 1700000000.0123456789abcdef0123456789abcdef, tenant_id: 1000, changed_field: status, new_value: in_progress, old_values: [resolved]';
      const liveText = `{"ExplainOnly":false,"result":[],"status":{"count":0,"execution":"FAILED","message":"${message}","query":"","reason":"U00","request_id":"r-1"}}`;

      it.each([
        ['whole', liveText],
        ['cut at 300 characters', liveText.slice(0, 300)],
      ])('reads status.message from the %s text', async (_, text) => {
        mockClient.patch.mockRejectedValueOnce(
          Object.assign(new Error(text), { response: { status: 404, headers: {} } })
        );
        await expect(update()).rejects.toThrow(
          new Error(`Netskope updateIncident failed (status 404): ${message}`)
        );
      });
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
      expect(error.response.status).toBe(429);
      expect(error.response.headers).toEqual({ 'retry-after': '1' });
      expect(mockClient.get).toHaveBeenCalledTimes(1);
    });

    it('throws an error without an HTTP response unchanged', async () => {
      const networkError = new Error('socket hang up');
      mockClient.get.mockRejectedValueOnce(networkError);
      await expect(run('listAlerts', {})).rejects.toBe(networkError);
      expect(networkError.message).toBe('socket hang up');
    });
  });
});
