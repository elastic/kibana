/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuthenticatedUser } from '@kbn/core/server';
import { isFileUploader } from './is_file_uploader';

const createUser = (fields: Partial<AuthenticatedUser>): AuthenticatedUser =>
  ({ username: 'alice', profile_uid: 'u_alice', ...fields }) as AuthenticatedUser;

describe('isFileUploader', () => {
  it('matches by profile id', () => {
    expect(
      isFileUploader({ uploader: { id: 'u_alice', name: 'alice' }, user: createUser({}) })
    ).toBe(true);
  });

  it('rejects another profile id, even with the same name', () => {
    expect(isFileUploader({ uploader: { id: 'u_bob', name: 'alice' }, user: createUser({}) })).toBe(
      false
    );
  });

  it('matches by name when the file has no profile id', () => {
    expect(isFileUploader({ uploader: { name: 'alice' }, user: createUser({}) })).toBe(true);
  });

  it('rejects another name when the file has no profile id', () => {
    expect(isFileUploader({ uploader: { name: 'bob' }, user: createUser({}) })).toBe(false);
  });

  it('rejects when the file has a profile id and the user has none', () => {
    expect(
      isFileUploader({
        uploader: { id: 'u_alice', name: 'alice' },
        user: createUser({ profile_uid: undefined }),
      })
    ).toBe(false);
  });

  it('rejects when the file has no uploader', () => {
    expect(isFileUploader({ uploader: undefined, user: createUser({}) })).toBe(false);
    expect(isFileUploader({ uploader: {}, user: createUser({}) })).toBe(false);
  });

  it('rejects when there is no user', () => {
    expect(isFileUploader({ uploader: { id: 'u_alice' }, user: null })).toBe(false);
  });
});
