/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */




import { asServiceAccountIdentity, WorkflowEffectiveIdentitySchema } from './schema';

describe('WorkflowEffectiveIdentitySchema', () => {
  it('reads a service account identity, inherited or not', () => {
    const inherited = {
      type: 'service_account',
      id: 'kibana/runner',
      inheritedFrom: { workloadId: 'parent-workflow' },
    };

    expect(WorkflowEffectiveIdentitySchema.parse(inherited)).toEqual(inherited);
    expect(
      WorkflowEffectiveIdentitySchema.parse({ type: 'service_account', id: 'kibana/runner' })
    ).toEqual({ type: 'service_account', id: 'kibana/runner' });
  });

  it.each(['owner', 'initiator'])('reads a user identity in %s mode', (mode) => {
    const identity = {
      type: 'user',
      mode,
      username: 'alice',
      realm: 'saml1',
      profileUid: 'u_alice',
      activationId: 'activation-1',
    };

    expect(WorkflowEffectiveIdentitySchema.parse(identity)).toEqual(identity);
  });

  it('reads a user identity without a profile, as for an API key', () => {
    const identity = { type: 'user', mode: 'owner', username: 'alice', realm: '_es_api_key' };

    expect(WorkflowEffectiveIdentitySchema.parse(identity)).toEqual(identity);
  });

  it.each([
    ['an unknown type', { type: 'robot', id: 'r2' }],
    ['a user without a mode', { type: 'user', username: 'alice', realm: 'saml1' }],
    ['a user in an unknown mode', { type: 'user', mode: 'admin', username: 'a', realm: 'r' }],
    ['a user without a username', { type: 'user', mode: 'owner', realm: 'saml1' }],
  ])('refuses %s', (_description, identity) => {
    expect(WorkflowEffectiveIdentitySchema.safeParse(identity).success).toBe(false);
  });
});

describe('asServiceAccountIdentity', () => {
  it('returns a service account identity', () => {
    const identity = { type: 'service_account' as const, id: 'kibana/runner' };

    expect(asServiceAccountIdentity(identity)).toBe(identity);
  });

  it('returns undefined for a user identity or no identity', () => {
    expect(
      asServiceAccountIdentity({ type: 'user', mode: 'owner', username: 'alice', realm: 'saml1' })
    ).toBeUndefined();
    expect(asServiceAccountIdentity(undefined)).toBeUndefined();
  });
});
