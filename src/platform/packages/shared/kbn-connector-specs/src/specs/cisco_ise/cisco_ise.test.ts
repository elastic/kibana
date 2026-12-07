/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getSchemaForAuthType } from '../../lib/get_schema_for_auth_type';
import { CiscoIse } from './cisco_ise';
import { encodeSegment, getBaseUrl } from './client';
import {
  ERS,
  NODE_URL,
  ersError,
  jsonResponse,
  mockCtx,
  searchResult,
  sentRequests,
} from './test_helpers';

const RISKY_ACTIONS = [
  'applyAncPolicy',
  'clearAncPolicy',
  'reauthenticateEndpoint',
  'terminateSession',
  'updateEndpoint',
  'updateEndpointGroup',
];

describe('Cisco ISE connector', () => {
  describe('metadata', () => {
    it('is the Cisco ISE connector for Agent Builder and Workflows, with basic auth and TLS', () => {
      expect(CiscoIse.metadata.id).toBe('.cisco_ise');
      expect(CiscoIse.metadata.displayName).toBe('Cisco ISE');
      expect([...(CiscoIse.metadata.supportedFeatureIds ?? [])].sort()).toEqual([
        'agentBuilder',
        'workflows',
      ]);
      expect(CiscoIse.auth?.types).toMatchObject([{ type: 'basic_with_tls' }]);
    });

    it('takes the CA certificate as an uploaded file, so the PEM keeps its line breaks', () => {
      const [authType] = CiscoIse.auth?.types ?? [];
      const { caCert } = getSchemaForAuthType(authType).schema.shape;
      expect(caCert.meta()).toMatchObject({
        widget: 'fileUpload',
        widgetOptions: { accept: '.pem,.crt' },
      });
    });

    it('offers the seventeen actions and keeps every state-changing one away from agents', () => {
      const actions = CiscoIse.actions ?? {};
      expect(Object.keys(actions)).toHaveLength(17);
      const notTools = Object.entries(actions)
        .filter(([, action]) => action.isTool === false)
        .map(([name]) => name)
        .sort();
      expect(notTools).toEqual(RISKY_ACTIONS);
      for (const name of RISKY_ACTIONS) {
        expect(actions[name].scope).not.toBe('read');
      }
    });
  });

  describe('configuration', () => {
    const schema = CiscoIse.schema;

    it('takes the node address and nothing else', () => {
      expect(schema?.safeParse({ url: NODE_URL }).success).toBe(true);
      expect(schema?.safeParse({}).success).toBe(false);
      expect(schema?.safeParse({ url: NODE_URL, region: 'eu' }).success).toBe(false);
    });

    it('rejects an http address and an over-long address when the connector is saved', () => {
      expect(schema?.safeParse({ url: 'http://ise.example.com' }).success).toBe(false);
      expect(
        schema?.safeParse({ url: `https://ise.example.com/${'a'.repeat(2048)}` }).success
      ).toBe(false);
    });

    it('sends requests to the origin of an https address only', () => {
      expect(getBaseUrl(mockCtx({ config: { url: 'https://ise.example.com/admin/' } }))).toBe(
        'https://ise.example.com'
      );
      expect(() => getBaseUrl(mockCtx({ config: { url: 'http://ise.example.com' } }))).toThrow(
        'Cisco ISE URL must use https.'
      );
    });
  });

  it('encodes a path segment and refuses dot segments', () => {
    expect(encodeSegment('a/b c', 'name')).toBe('a%2Fb%20c');
    expect(() => encodeSegment('.', 'name')).toThrow('Cisco ISE name must not be ".".');
  });

  describe('test connection', () => {
    const runTest = (ctx: ReturnType<typeof mockCtx>) => {
      const handler = CiscoIse.test?.handler;
      if (!handler) throw new Error('no test handler');
      return handler(ctx);
    };

    it('reads one endpoint group and reports the total', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(searchResult([{ id: 'g' }])) });

      expect(CiscoIse.test?.enabled).toBe(true);
      expect(await runTest(ctx)).toEqual({ endpointGroups: 1 });
      expect(sentRequests(ctx)).toEqual([
        {
          method: 'GET',
          url: `${ERS}/endpointgroup`,
          headers: { Accept: 'application/json' },
          params: { size: 1, page: 1 },
        },
      ]);
    });

    it('fails when the answer is not an endpoint group list, such as a login page', async () => {
      const ctx = mockCtx({
        request: jest.fn().mockResolvedValue(jsonResponse('<html><body>Login</body></html>')),
      });
      await expect(runTest(ctx)).rejects.toThrow(
        'Cisco ISE did not answer with an endpoint group list.'
      );
    });

    it('surfaces a refused login with the status and the reason ISE sent', async () => {
      const ctx = mockCtx({ request: jest.fn().mockRejectedValue(ersError(401, 'Unauthorized')) });
      await expect(runTest(ctx)).rejects.toMatchObject({
        message: 'Cisco ISE connection test failed with status code 401: Unauthorized',
        response: { status: 401 },
      });
    });
  });
});
