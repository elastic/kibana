/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { identifiedShare, identityEvals, resolveIdentity } from './identity';

describe('resolveIdentity', () => {
  it('is the user when the event has a user id, before anything else', () => {
    expect(resolveIdentity({ userId: 'u-1', anonymousId: 'a-1', sessionId: 's-1' })).toEqual({
      id: 'u-1',
      kind: 'user',
    });
  });

  it('is the anonymous visitor when there is no user id', () => {
    expect(resolveIdentity({ anonymousId: 'a-1', sessionId: 's-1' })).toEqual({
      id: 'a-1',
      kind: 'anonymous',
    });
  });

  it('is the session when there is neither', () => {
    expect(resolveIdentity({ sessionId: 's-1' })).toEqual({ id: 's-1', kind: 'session' });
    expect(resolveIdentity({ userId: null, anonymousId: null, sessionId: 's-1' })).toEqual({
      id: 's-1',
      kind: 'session',
    });
  });

  it('takes a blank id as none, and trims one', () => {
    expect(resolveIdentity({ userId: '  ', anonymousId: '', sessionId: 's-1' })).toEqual({
      id: 's-1',
      kind: 'session',
    });
    expect(resolveIdentity({ userId: ' u-1 ', sessionId: 's-1' })).toEqual({
      id: 'u-1',
      kind: 'user',
    });
  });
});

describe('identifiedShare', () => {
  it('is the share of the identities that are not just a session', () => {
    expect(identifiedShare({ user: 20, anonymous: 30, session: 50 })).toBe(0.5);
    expect(identifiedShare({ user: 0, anonymous: 0, session: 40 })).toBe(0);
    expect(identifiedShare({ user: 10, anonymous: 0, session: 0 })).toBe(1);
  });

  it('is 0 without any identity', () => {
    expect(identifiedShare({ user: 0, anonymous: 0, session: 0 })).toBe(0);
  });
});

describe('identityEvals', () => {
  const query = (options?: Parameters<typeof identityEvals>[0]) =>
    identityEvals(options).join('\n');

  it('reads the user id from the event and from the resource, a blank one as none', () => {
    expect(query()).toContain(
      'TRIM(TO_STRING(attributes.user.id)), TRIM(TO_STRING(resource.attributes.user.id))'
    );
    expect(query()).toContain('identity_user = CASE(identity_user == "", null, identity_user)');
  });

  it('falls back to the session id, and has no anonymous id until a field is given', () => {
    expect(query()).toContain('identity_anonymous = null');
    expect(query()).toContain(
      'identity = COALESCE(identity_user, identity_anonymous, TO_STRING(attributes.session.id))'
    );
  });

  it('reads the anonymous id from the field it is given', () => {
    expect(query({ anonymousIdField: 'attributes.visitor.id' })).toContain(
      'identity_anonymous = TRIM(TO_STRING(attributes.visitor.id))'
    );
  });

  it('names the kind in the order the kinds are tried', () => {
    expect(query()).toMatch(
      /identity_kind = CASE\(\s*identity_user IS NOT NULL, "user",\s*identity_anonymous IS NOT NULL, "anonymous",\s*"session"\s*\)/
    );
  });
});
