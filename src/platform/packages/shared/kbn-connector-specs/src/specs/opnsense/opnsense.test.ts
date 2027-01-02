/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { generateSecretsSchemaFromSpec } from '../../lib/generate_secrets_schema_from_spec';
import { Opnsense } from './opnsense';
import { answering, API_URL, makeCtx } from './test_helpers';

describe('OPNsense connector spec', () => {
  it('offers its five reads to agents, and keeps the four changes for workflows', () => {
    expect(
      Object.entries(Opnsense.actions).map(([name, { scope, isTool }]) => [name, scope, isTool])
    ).toEqual([
      ['listAliases', 'read', true],
      ['listAliasAddresses', 'read', true],
      ['findAliasesByIp', 'read', true],
      ['blockIp', 'write', false],
      ['unblockIp', 'destroy', false],
      ['listFirewallRules', 'read', true],
      ['listStates', 'read', true],
      ['killStatesByIp', 'destroy', false],
      ['killStateById', 'destroy', false],
    ]);
  });

  it('checks the URL against the allowed hosts', () => {
    expect(Opnsense.validateUrls).toEqual({ fields: ['url'] });
  });

  it('takes the key and the secret as basic credentials, with the certificate of the firewall', () => {
    const schema = generateSecretsSchemaFromSpec(Opnsense.auth);
    const secrets = { authType: 'basic_with_tls', username: 'key', password: 'secret' };
    expect(schema.safeParse({ ...secrets, verificationMode: 'certificate' }).success).toBe(true);
    expect(schema.safeParse({ ...secrets, password: '' }).success).toBe(false);
  });

  describe('connection test', () => {
    it('reads the names of the firewall tables, which changes nothing', async () => {
      const request = answering(['bogons', 'elastic_blocklist']);
      await expect(Opnsense.test.handler(makeCtx(request))).resolves.toEqual({});
      expect(request.mock.calls).toEqual([
        [{ method: 'GET', url: `${API_URL}/firewall/alias_util/aliases` }],
      ]);
    });

    it('fails with the error of the request', async () => {
      const error = new Error('Request failed with status code 401');
      const request = jest.fn().mockRejectedValue(error);
      await expect(Opnsense.test.handler(makeCtx(request))).rejects.toBe(error);
    });
  });
});
