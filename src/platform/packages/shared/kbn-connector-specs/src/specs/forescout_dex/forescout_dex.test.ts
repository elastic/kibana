/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import { loggerMock } from '@kbn/logging-mocks';
import type { ActionContext, AuthContext } from '../../connector_spec';
import { getConnectorSpec } from '../../..';
import { BasicWithTlsAuth } from '../../auth_types/basic_with_tls_server';
import { ForescoutDex } from './forescout_dex';

const BASE_URL = 'https://forescout.example.com';
const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';
const statusBody = (code: string, message: string) =>
  `${XML_DECLARATION}<FSAPI TYPE="response" API_VERSION="2.0"><STATUS><CODE>${code}</CODE><MESSAGE>${message}</MESSAGE></STATUS></FSAPI>`;
const OK_BODY = statusBody('FSAPI_OK', 'Transaction was handled successfully');

describe('ForescoutDex', () => {
  const mockClient = { post: jest.fn() };
  const mockContext = {
    client: mockClient,
    config: { url: `${BASE_URL}/` },
    secrets: {
      authType: 'basic_with_tls',
      username: 'dex-user@soc-account',
      password: 'secret-password',
    },
    log: { debug: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;

  const runAction = (name: string, input: unknown) => {
    const action = ForescoutDex.actions[name];
    return action.handler(mockContext, action.input.parse(input));
  };

  const expectPost = (path: string, document: string) => {
    expect(mockClient.post).toHaveBeenCalledTimes(1);
    expect(mockClient.post).toHaveBeenCalledWith(`${BASE_URL}${path}`, document, {
      headers: { 'Content-Type': 'application/xml' },
      responseType: 'text',
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient.post.mockResolvedValue({ status: 200, data: OK_BODY });
  });

  it('is discoverable via getConnectorSpec', () => {
    expect(getConnectorSpec('.forescout_dex')).toBe(ForescoutDex);
  });

  it('ships Basic authentication with TLS and keeps every action away from agents', () => {
    const types = (ForescoutDex.auth?.types as Array<{ type: string }>).map(({ type }) => type);
    expect(types).toEqual(['basic_with_tls']);
    expect(ForescoutDex.metadata.isTechnicalPreview).toBe(true);
    expect(ForescoutDex.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
    expect(Object.values(ForescoutDex.actions).map(({ isTool }) => isTool)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('signs in with the username exactly as given, including @ and the account name', async () => {
    const client = axios.create();
    let sentAuth: unknown;
    client.defaults.adapter = async (config) => {
      sentAuth = config.auth;
      return { status: 200, statusText: 'OK', headers: {}, config, data: OK_BODY };
    };
    const authContext: AuthContext = {
      getCustomHostSettings: () => undefined,
      getToken: async () => null,
      logger: loggerMock.create(),
      sslSettings: {},
    };
    await BasicWithTlsAuth.configure?.(authContext, client, {
      username: 'dex-user@soc-account',
      password: 'secret-password',
      verificationMode: 'none',
    });

    await ForescoutDex.test?.handler({ ...mockContext, client });
    expect(sentAuth).toEqual({ username: 'dex-user@soc-account', password: 'secret-password' });
  });

  describe('config schema', () => {
    const parseConfig = (url: string) => ForescoutDex.schema?.safeParse({ url }).success;

    it('has no account name field', () => {
      const result = ForescoutDex.schema?.safeParse({ url: BASE_URL, accountName: 'soc-account' });
      expect(result?.data).toEqual({ url: BASE_URL });
    });

    it('accepts an https URL with a port', () => {
      expect(parseConfig('https://forescout.example.com:8443')).toBe(true);
    });

    it('rejects an http URL', () => {
      expect(parseConfig('http://forescout.example.com')).toBe(false);
    });

    it('rejects a value that is not a URL with the URL message and does not throw', () => {
      ['forescout.example.com', 'https://'].forEach((value) => {
        const result = ForescoutDex.schema?.safeParse({ url: value });
        expect(result?.success).toBe(false);
        expect(result?.error?.issues.map((issue) => issue.message)).toEqual([
          'Use an https:// URL.',
        ]);
      });
    });

    it('rejects a URL with a path or query', () => {
      expect(parseConfig('https://forescout.example.com/fsapi')).toBe(false);
      expect(parseConfig('https://forescout.example.com?a=b')).toBe(false);
    });
  });

  describe('input limits', () => {
    const property = { name: 'dex_risk', values: ['high'] };
    const row = { fields: [{ name: 'user', value: 'alice' }] };
    const host = { hostKey: '10.0.0.5' };
    const repeat = <T>(item: T, count: number) => Array.from({ length: count }, () => item);
    const parseInput = (action: string, input: unknown) =>
      ForescoutDex.actions[action].input.safeParse(input).success;
    const parseUrl = (length: number) =>
      ForescoutDex.schema?.safeParse({
        url: `https://${'a'.repeat(length - 'https://.com'.length)}.com`,
      }).success;

    it.each([
      ['properties', 50, (n: number) => ({ ...host, properties: repeat(property, n) })],
      [
        'composite rows',
        50,
        (n: number) => ({
          ...host,
          compositeProperties: [{ name: 'dex_owner', rows: repeat(row, n) }],
        }),
      ],
      [
        'values to remove',
        500,
        (n: number) => ({ lists: ['Blocked Hosts'], values: repeat('x', n) }),
      ],
    ])('accepts %s up to the limit and refuses one more', (_name, limit, build) => {
      const action = _name === 'values to remove' ? 'removeHostsFromList' : 'updateHostFields';
      expect(parseInput(action, build(limit))).toBe(true);
      expect(parseInput(action, build(limit + 1))).toBe(false);
    });

    it('accepts a URL of 2048 characters and refuses a longer one', () => {
      expect(parseUrl(2048)).toBe(true);
      expect(parseUrl(2049)).toBe(false);
    });
  });

  describe('updateHostFields', () => {
    it('sends one update that never creates a host and returns the status', async () => {
      const result = await runAction('updateHostFields', {
        hostKey: '10.0.0.5',
        properties: [{ name: 'dex_risk', values: ['high'] }],
        compositeProperties: [
          { name: 'dex_owner', rows: [{ fields: [{ name: 'user', value: 'alice' }] }] },
        ],
      });

      expectPost(
        '/fsapi/niCore/Hosts',
        `${XML_DECLARATION}<FSAPI TYPE="request" API_VERSION="2.0"><TRANSACTION TYPE="update"><OPTIONS CREATE_NEW_HOST="false"/><HOST_KEY NAME="ip" VALUE="10.0.0.5"/><PROPERTIES><PROPERTY NAME="dex_risk"><VALUE>high</VALUE></PROPERTY><TABLE_PROPERTY NAME="dex_owner"><ROW><CPROPERTY NAME="user"><CVALUE>alice</CVALUE></CPROPERTY></ROW></TABLE_PROPERTY></PROPERTIES></TRANSACTION></FSAPI>`
      );
      expect(result).toEqual({
        code: 'FSAPI_OK',
        message: 'Transaction was handled successfully',
        hostKeyType: 'ip',
        hostKey: '10.0.0.5',
        propertyNames: ['dex_risk'],
        compositePropertyNames: ['dex_owner'],
      });
    });

    it('sends a MAC host key when hostKeyType is mac', async () => {
      await runAction('updateHostFields', {
        hostKeyType: 'mac',
        hostKey: '00:50:56:a1:b2:c3',
        properties: [{ name: 'dex_risk', values: ['low'] }],
      });
      expect(mockClient.post.mock.calls[0][1]).toContain(
        '<HOST_KEY NAME="mac" VALUE="00:50:56:a1:b2:c3"/>'
      );
    });

    it.each([
      ['plain hex, as eyeSight listHosts returns it', '005056a1b2c3'],
      ['plain upper-case hex', '005056A1B2C3'],
      ['colons', '00:50:56:a1:b2:c3'],
      ['upper-case colons', '00:50:56:A1:B2:C3'],
      ['dashes', '00-50-56-A1-B2-C3'],
      ['dots', '0050.56a1.b2c3'],
    ])('sends a MAC given as %s in lower-case colon form', async (_form, hostKey) => {
      await runAction('updateHostFields', {
        hostKeyType: 'mac',
        hostKey,
        properties: [{ name: 'dex_risk', values: ['low'] }],
      });
      expect(mockClient.post.mock.calls[0][1]).toContain(
        '<HOST_KEY NAME="mac" VALUE="00:50:56:a1:b2:c3"/>'
      );
    });

    it.each([
      ['mixed separators', '00:50-56:a1-b2:c3'],
      ['11 hex digits', '005056a1b2c'],
      ['13 hex digits', '005056a1b2c3d'],
      ['non-hex digits', '005056a1b2cz'],
      ['dots in the wrong places', '0050.56a1b2.c3'],
    ])('refuses a MAC given as %s', (_form, hostKey) => {
      const result = ForescoutDex.actions.updateHostFields.input.safeParse({
        hostKeyType: 'mac',
        hostKey,
        properties: [{ name: 'dex_risk', values: ['low'] }],
      });
      expect(result.success).toBe(false);
    });

    it('leaves an IP host key alone and does not read it as a MAC', async () => {
      await runAction('updateHostFields', {
        hostKey: '10.0.0.5',
        properties: [{ name: 'dex_risk', values: ['low'] }],
      });
      expect(mockClient.post.mock.calls[0][1]).toContain('<HOST_KEY NAME="ip" VALUE="10.0.0.5"/>');
    });

    it('accepts a composite field name of 128 characters and refuses 129', () => {
      const { input } = ForescoutDex.actions.updateHostFields;
      const parseField = (name: string) =>
        input.safeParse({
          hostKey: '10.0.0.5',
          compositeProperties: [{ name: 'dex_table', rows: [{ fields: [{ name, value: 'v' }] }] }],
        }).success;
      expect(parseField('f'.repeat(128))).toBe(true);
      expect(parseField('f'.repeat(129))).toBe(false);
    });

    it('refuses an IPv6 address, a MAC address keyed as ip, and a call with no properties', () => {
      const { input } = ForescoutDex.actions.updateHostFields;
      const properties = [{ name: 'dex_risk', values: ['high'] }];
      expect(input.safeParse({ hostKey: 'fe80::1', properties }).success).toBe(false);
      expect(input.safeParse({ hostKey: '00:50:56:a1:b2:c3', properties }).success).toBe(false);
      const result = input.safeParse({ hostKey: '10.0.0.5', properties: [] });
      expect(result.error?.issues[0].message).toBe(
        'updateHostFields needs at least one entry in properties or compositeProperties'
      );
    });
  });

  describe('list actions', () => {
    it('addHostsToList adds every value to every named list', async () => {
      const result = await runAction('addHostsToList', {
        lists: ['Blocked Hosts', 'Watch'],
        values: ['10.0.0.5', 'CORP\\alice'],
      });

      const list = (name: string) =>
        `<LIST NAME="${name}"><VALUE>10.0.0.5</VALUE><VALUE>CORP\\alice</VALUE></LIST>`;
      expectPost(
        '/fsapi/niCore/Lists',
        `${XML_DECLARATION}<FSAPI TYPE="request" API_VERSION="2.0"><TRANSACTION TYPE="add_list_values"><LISTS>${list(
          'Blocked Hosts'
        )}${list('Watch')}</LISTS></TRANSACTION></FSAPI>`
      );
      expect(result).toEqual({
        code: 'FSAPI_OK',
        message: 'Transaction was handled successfully',
        lists: ['Blocked Hosts', 'Watch'],
        valueCount: 2,
      });
    });

    it('removeHostsFromList removes the named values only', async () => {
      await runAction('removeHostsFromList', { lists: ['Blocked Hosts'], values: ['10.0.0.5'] });
      expectPost(
        '/fsapi/niCore/Lists',
        `${XML_DECLARATION}<FSAPI TYPE="request" API_VERSION="2.0"><TRANSACTION TYPE="delete_list_values"><LISTS><LIST NAME="Blocked Hosts"><VALUE>10.0.0.5</VALUE></LIST></LISTS></TRANSACTION></FSAPI>`
      );
    });

    it('removeHostsFromList refuses an empty values array and a blank list name', () => {
      const { input } = ForescoutDex.actions.removeHostsFromList;
      expect(input.safeParse({ lists: ['Blocked Hosts'], values: [] }).success).toBe(false);
      expect(input.safeParse({ lists: ['  '], values: ['10.0.0.5'] }).success).toBe(false);
    });
  });

  describe('errors', () => {
    const add = () => runAction('addHostsToList', { lists: ['Blocked Hosts'], values: ['x'] });
    const AUTH_FAILED_BODY = statusBody('FSAPI_AUTHENTICATION_FAILED', ': Authentication Failed');
    const credentialsRefused = (action: string) =>
      `${action}: Forescout refused the DEX credentials (FSAPI_AUTHENTICATION_FAILED). Check the username (the DEX user name followed by @ and the account name) and password, and that the Kibana address is on the DEX IP allowlist.`;
    const httpError = (status: number, data?: string) =>
      Object.assign(new Error(`Request failed with status code ${status}`), {
        response: { status, data },
      });

    it('reports an authentication failure in the body without retrying', async () => {
      mockClient.post.mockResolvedValue({ status: 200, data: AUTH_FAILED_BODY });
      await expect(add()).rejects.toThrow(credentialsRefused('addHostsToList'));
      expect(mockClient.post).toHaveBeenCalledTimes(1);
    });

    it.each([401, 403])(
      'names the credentials on HTTP %i with an authentication failure body, keeping the status',
      async (status) => {
        const error = httpError(status, AUTH_FAILED_BODY);
        mockClient.post.mockRejectedValue(error);
        await expect(add()).rejects.toBe(error);
        expect(error.message).toBe(credentialsRefused('addHostsToList'));
        expect(error.response.status).toBe(status);
        expect(mockClient.post).toHaveBeenCalledTimes(1);
      }
    );

    it('names the credentials for every action and the connection test on HTTP 401', async () => {
      const calls: Array<[string, () => Promise<unknown>]> = [
        [
          'updateHostFields',
          () =>
            runAction('updateHostFields', {
              hostKey: '10.0.0.5',
              properties: [{ name: 'dex_risk', values: ['high'] }],
            }),
        ],
        ['addHostsToList', add],
        [
          'removeHostsFromList',
          () => runAction('removeHostsFromList', { lists: ['Blocked Hosts'], values: ['x'] }),
        ],
        ['test', async () => ForescoutDex.test?.handler(mockContext)],
      ];
      for (const [name, call] of calls) {
        mockClient.post.mockRejectedValueOnce(httpError(401, AUTH_FAILED_BODY));
        await expect(call()).rejects.toThrow(credentialsRefused(name));
      }
    });

    it('keeps the platform error of an HTTP 401 without a Forescout status', async () => {
      const error = httpError(401);
      mockClient.post.mockRejectedValue(error);
      await expect(add()).rejects.toBe(error);
      expect(error.message).toBe('Request failed with status code 401');
    });

    it.each([
      [
        'updateHostFields',
        { hostKey: '10.0.0.5', properties: [{ name: 'dex_risk', values: ['high'] }] },
        'FSAPI/TRANSACTION/PROPERTIES/PROPERTY: Unknown property [dex_risk]',
      ],
      [
        'addHostsToList',
        { lists: ['Blocked Hosts'], values: ['x'] },
        'FSAPI/TRANSACTION/LISTS/LIST: Unknown list [Blocked Hosts]',
      ],
      [
        'removeHostsFromList',
        { lists: ['Blocked Hosts'], values: ['x'] },
        'FSAPI/TRANSACTION/LISTS/LIST: Unknown list [Blocked Hosts]',
      ],
    ])(
      '%s shows the Forescout code and message of an HTTP 400, keeping the status',
      async (action, input, message) => {
        const error = httpError(400, statusBody('FSAPI_BAD_REQUEST_DATA', message));
        mockClient.post.mockRejectedValue(error);
        await expect(runAction(action, input)).rejects.toBe(error);
        expect(error.message).toBe(
          `${action}: Forescout returned FSAPI_BAD_REQUEST_DATA: ${message}`
        );
        expect(error.response.status).toBe(400);
      }
    );

    it('shows the Forescout code and message of an HTTP 500', async () => {
      const error = httpError(500, statusBody('FSAPI_INTERNAL_ERROR', 'Internal error'));
      mockClient.post.mockRejectedValue(error);
      await expect(add()).rejects.toBe(error);
      expect(error.message).toBe(
        'addHostsToList: Forescout returned FSAPI_INTERNAL_ERROR: Internal error'
      );
      expect(error.response.status).toBe(500);
    });

    it('keeps the platform error of an HTTP 400 without a Forescout status', async () => {
      const error = httpError(400, '');
      mockClient.post.mockRejectedValue(error);
      await expect(add()).rejects.toBe(error);
      expect(error.message).toBe('Request failed with status code 400');
    });

    it('reports any other Forescout code with its message', async () => {
      mockClient.post.mockResolvedValue({ status: 200, data: statusBody('FSAPI_X', 'List x') });
      await expect(add()).rejects.toThrow('addHostsToList: Forescout returned FSAPI_X: List x');
    });

    it('fails closed on an answer without a Forescout status', async () => {
      mockClient.post.mockResolvedValue({ status: 200, data: '<html>login</html>' });
      await expect(add()).rejects.toThrow(
        'addHostsToList: Forescout returned a response the connector does not recognize. Check in the Forescout Console whether the change was made before you run the action again.'
      );
    });

    it('throws the platform error of a failed request once', async () => {
      const error = Object.assign(new Error('Request failed with status code 401'), {
        response: { status: 401 },
      });
      mockClient.post.mockRejectedValue(error);
      await expect(add()).rejects.toBe(error);
      expect(mockClient.post).toHaveBeenCalledTimes(1);
    });
  });

  it('tests the connection with a list request that names no list', async () => {
    const result = await ForescoutDex.test?.handler(mockContext);
    expectPost(
      '/fsapi/niCore/Lists',
      `${XML_DECLARATION}<FSAPI TYPE="request" API_VERSION="2.0"><TRANSACTION TYPE="add_list_values"><LISTS/></TRANSACTION></FSAPI>`
    );
    expect(result).toEqual({
      code: 'FSAPI_OK',
      message: 'Transaction was handled successfully',
    });
  });
});
