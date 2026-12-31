/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { carriesSecret, secretPrefix, withoutSecretAuth } from './secret_auth';

const call = { method: 'POST', url: 'https://x.test/a', headers: { 'x-key': 'kbnsecretapiKeyq' } };

describe('withoutSecretAuth', () => {
  it('takes a secret sent as is in a header for api_key_header auth', () => {
    expect(withoutSecretAuth({ ...call, data: new URLSearchParams({ a: 'b' }) })).toMatchObject({
      auth: { type: 'api_key_header', defaults: { headerField: 'x-key' } },
      call: { headers: {} },
    });
  });

  it.each([
    ['form', new URLSearchParams({ token: 'kbnsecrettokenq' })],
    ['JSON', { token: 'kbnsecrettokenq' }],
  ])('refuses a second secret in a %s body', (_name, data) => {
    expect(carriesSecret({ method: 'POST', url: call.url, data })).toBe(true);
    expect(withoutSecretAuth({ ...call, data })).toBeUndefined();
  });
});

describe('secretPrefix', () => {
  const withHeaders = (headers: Record<string, string>) => ({ ...call, headers });

  it('gives the fixed prefix a header holds before the secret', () => {
    expect(secretPrefix(withHeaders({ Authorization: 'ApiToken kbnsecretapiKeyq' }))).toBe(
      'ApiToken'
    );
  });

  it('gives none for a secret sent as is, inside other text, or in a second place', () => {
    expect(secretPrefix(call)).toBeUndefined();
    expect(secretPrefix(withHeaders({ a: 'Key id=1, key=kbnsecretapiKeyq' }))).toBeUndefined();
    expect(
      secretPrefix(withHeaders({ a: 'ApiToken kbnsecretapiKeyq', b: 'kbnsecretapiKeyq' }))
    ).toBeUndefined();
  });
});
