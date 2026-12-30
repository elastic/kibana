/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { carriesSecret, withoutSecretAuth } from './secret_auth';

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
