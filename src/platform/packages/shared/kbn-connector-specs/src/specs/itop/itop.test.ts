/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { generateSecretsSchemaFromSpec } from '../../lib/generate_secrets_schema_from_spec';
import { Itop } from './itop';
import { answering, INVALID_LOGIN, makeCtx, sentOperation } from './test_helpers';

describe('iTop connector spec', () => {
  it('offers its twelve actions to agents, and marks those that change a ticket', () => {
    expect(
      Object.entries(Itop.actions).map(([name, { scope, isTool }]) => [name, scope, isTool])
    ).toEqual([
      ['searchTickets', 'read', true],
      ['getTicket', 'read', true],
      ['createTicket', 'write', true],
      ['updateTicket', 'destroy', true],
      ['addLogEntry', 'write', true],
      ['assignTicket', 'destroy', true],
      ['resolveTicket', 'destroy', true],
      ['reopenTicket', 'destroy', true],
      ['searchReferenceData', 'read', true],
      ['searchConfigurationItems', 'read', true],
      ['getConfigurationItem', 'read', true],
      ['getImpactedItems', 'read', true],
    ]);
  });

  it('checks the URL against the allowed hosts', () => {
    expect(Itop.validateUrls).toEqual({ fields: ['url'] });
  });

  it('sends the token in the header of iTop', () => {
    const schema = generateSecretsSchemaFromSpec(Itop.auth);
    const secrets = { authType: 'api_key_header_with_tls', apiKey: 'token' };
    expect(schema.parse(secrets)).toEqual({ ...secrets, headerField: 'Auth-Token' });
    expect(schema.safeParse({ ...secrets, apiKey: '' }).success).toBe(false);
  });

  describe('connection test', () => {
    it('lists the operations of the API, which changes nothing', async () => {
      const request = answering({ code: 0, message: 'Operations: 7', version: '1.4' });
      await expect(Itop.test.handler(makeCtx(request))).resolves.toEqual({});
      expect(request).toHaveBeenCalledTimes(1);
      expect(sentOperation(request)).toEqual({ operation: 'list_operations' });
    });

    it.each([
      [INVALID_LOGIN.message, INVALID_LOGIN],
      [
        'The profile REST Services User is required',
        {
          code: 1,
          message:
            'Error: This user is not authorized to use the web services. (The profile REST Services User is required to access the REST web services)',
        },
      ],
      ['iTop did not return an API response', '<html><body>Sign in</body></html>'],
    ])('fails with "%s"', async (message, body) => {
      await expect(Itop.test.handler(makeCtx(answering(body)))).rejects.toThrow(message);
    });
  });
});
