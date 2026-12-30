/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { pickAuth } from './port_connector';
import type { AuthRewrite } from './secret_auth';

const native = { authRewrite: undefined };
const rewriteTo = (headerField: string): { authRewrite: AuthRewrite } => ({
  authRewrite: { type: 'api_key_header', defaults: { headerField } },
});

describe('pickAuth', () => {
  it("keeps the connector's auth when a single action sends the key itself", () => {
    expect(pickAuth({ odd: rewriteTo('x-a'), one: native, two: native })).toEqual({
      rewrite: undefined,
      otherAuth: ['odd'],
    });
  });

  it('keeps the rewrite most actions share, whatever their order', () => {
    const actions = { first: rewriteTo('x-a'), one: rewriteTo('x-b'), two: rewriteTo('x-b') };
    expect(pickAuth({ ...actions, last: native })).toEqual({
      rewrite: rewriteTo('x-b').authRewrite,
      otherAuth: expect.arrayContaining(['first', 'last']),
    });
  });

  it("prefers the connector's auth in a tie", () => {
    expect(pickAuth({ one: rewriteTo('x-a'), two: native }).rewrite).toBeUndefined();
  });
});
