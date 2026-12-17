/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { AuthContext } from '../connector_spec';
import { fromConnectorSpecSchema } from '../lib/deserialize_connector_spec';
import { serializeConnectorSpec } from '../lib/serialize_connector_spec';
import { McpServer } from '../specs/mcp_server/mcp_server';
import { CustomHeadersAuth } from './custom_headers';

const mockAuthContext: AuthContext = {
  getCustomHostSettings: () => undefined,
  getToken: async () => null,
  logger: loggerMock.create(),
  sslSettings: {},
};

const parse = (headers: unknown) => CustomHeadersAuth.schema.safeParse({ headers });

describe('CustomHeadersAuth', () => {
  describe('schema', () => {
    it('accepts valid headers', () => {
      expect(parse({ 'X-Api-Key': 'abc', 'X-Tenant': 'acme' }).success).toBe(true);
    });

    it.each([
      ['no headers', {}],
      ['an invalid name', { 'bad name': 'x' }],
      ['an empty value', { 'X-A': '' }],
      ['a multi-line value', { 'X-A': 'one\r\nInjected: yes' }],
      ['a reserved name', { Host: 'example.com' }],
      ['a reserved name in another case', { 'Content-Length': '1' }],
      ['a non-string value', { 'X-A': 1 }],
    ])('rejects %s', (_label, headers) => {
      expect(parse(headers).success).toBe(false);
    });
  });

  it('returns every header as an auth header', async () => {
    const { getAuthHeaders } = CustomHeadersAuth;
    if (!getAuthHeaders) throw new Error('CustomHeadersAuth.getAuthHeaders is not defined');

    await expect(
      getAuthHeaders(mockAuthContext, { headers: { 'X-Api-Key': 'abc', 'X-Tenant': 'acme' } })
    ).resolves.toEqual({ 'X-Api-Key': 'abc', 'X-Tenant': 'acme' });
  });

  it('reaches the form as a sensitive key-value field for a spec that offers it', () => {
    const { schema } = serializeConnectorSpec(McpServer, {
      isPfxEnabled: false,
      isEarsEnabled: false,
      isEarsExperimentalEnabled: false,
    });
    const form = fromConnectorSpecSchema(schema);
    expect(form).toBeDefined();

    const serialized = JSON.stringify(schema);
    expect(serialized).toContain('custom_headers');
    expect(serialized).toContain('"widget":"keyValue"');
    expect(serialized).toContain('"sensitive":true');
  });
});
