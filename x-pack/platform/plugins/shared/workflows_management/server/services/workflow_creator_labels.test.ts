/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UserProfile, UserProfileUserInfo } from '@kbn/core/server';
import { loggingSystemMock, userProfileServiceMock } from '@kbn/core/server/mocks';
import { labelCreatorBuckets } from './workflow_creator_labels';

const profile = (uid: string, user: UserProfileUserInfo): UserProfile => ({
  uid,
  enabled: true,
  data: {},
  user,
});

const bucket = (key: string, ownerUid?: string) => ({
  key,
  doc_count: 1,
  owner_id: { buckets: ownerUid ? [{ key: ownerUid }] : [] },
});

const setup = () => {
  const userProfile = userProfileServiceMock.createStart();
  userProfile.bulkGet.mockResolvedValue([]);
  userProfile.suggest.mockResolvedValue([]);
  return { userProfile, deps: { userProfile, logger: loggingSystemMock.createLogger() } };
};

describe('labelCreatorBuckets', () => {
  it('labels numeric usernames with the display name of their owner profile, looked up once', async () => {
    const { userProfile, deps } = setup();
    userProfile.bulkGet.mockResolvedValue([
      profile('u_jane', { username: '1142639743', full_name: 'Jane Doe' }),
      profile('u_john', { username: '2242639743', email: 'john@example.com' }),
    ]);

    const result = await labelCreatorBuckets(deps, [
      bucket('1142639743', 'u_jane'),
      bucket('2242639743', 'u_john'),
    ]);

    expect(userProfile.bulkGet).toHaveBeenCalledTimes(1);
    expect(userProfile.bulkGet).toHaveBeenCalledWith({ uids: new Set(['u_jane', 'u_john']) });
    expect(userProfile.suggest).not.toHaveBeenCalled();
    expect(result).toStrictEqual([
      { key: '1142639743', label: 'Jane Doe', doc_count: 1 },
      { key: '2242639743', label: 'john@example.com', doc_count: 1 },
    ]);
  });

  it('ignores an owner profile of another user and looks the creator up by username', async () => {
    const { userProfile, deps } = setup();
    userProfile.bulkGet.mockResolvedValue([
      profile('u_admin', { username: '9999999999', full_name: 'Admin' }),
    ]);
    userProfile.suggest.mockResolvedValue([
      profile('u_jane', { username: '1142639743', full_name: 'Jane Doe' }),
    ]);

    const result = await labelCreatorBuckets(deps, [bucket('1142639743', 'u_admin')]);

    expect(userProfile.suggest).toHaveBeenCalledWith({ name: '1142639743' });
    expect(result).toStrictEqual([{ key: '1142639743', label: 'Jane Doe', doc_count: 1 }]);
  });

  it('labels numeric usernames without an owner profile by an exact username match', async () => {
    const { userProfile, deps } = setup();
    userProfile.suggest.mockResolvedValue([
      profile('u_other', { username: '11426397430', full_name: 'Someone Else' }),
      profile('u_jane', { username: '1142639743', full_name: 'Jane Doe' }),
    ]);

    const result = await labelCreatorBuckets(deps, [bucket('1142639743')]);

    expect(userProfile.bulkGet).not.toHaveBeenCalled();
    expect(result).toStrictEqual([{ key: '1142639743', label: 'Jane Doe', doc_count: 1 }]);
  });

  it('keeps the username when no single profile matches it exactly', async () => {
    const { userProfile, deps } = setup();
    userProfile.suggest.mockResolvedValue([
      profile('u_a', { username: '1142639743', full_name: 'Jane Doe' }),
      profile('u_b', { username: '1142639743', full_name: 'Jane Roe' }),
    ]);

    const result = await labelCreatorBuckets(deps, [bucket('1142639743'), bucket('42')]);

    expect(result).toStrictEqual([
      { key: '1142639743', label: '1142639743', doc_count: 1 },
      { key: '42', label: '42', doc_count: 1 },
    ]);
  });

  it('adds the email to the label of creators that share a name', async () => {
    const { userProfile, deps } = setup();
    userProfile.bulkGet.mockResolvedValue([
      profile('u_a', { username: '1142639743', full_name: 'Jane Doe', email: 'jane@a.com' }),
      profile('u_b', { username: '2242639743', full_name: 'Jane Doe', email: 'jane@b.com' }),
      profile('u_c', { username: '3342639743', full_name: 'John Roe', email: 'john@c.com' }),
    ]);

    const result = await labelCreatorBuckets(deps, [
      bucket('1142639743', 'u_a'),
      bucket('2242639743', 'u_b'),
      bucket('3342639743', 'u_c'),
    ]);

    expect(result).toStrictEqual([
      { key: '1142639743', label: 'Jane Doe (jane@a.com)', doc_count: 1 },
      { key: '2242639743', label: 'Jane Doe (jane@b.com)', doc_count: 1 },
      { key: '3342639743', label: 'John Roe', doc_count: 1 },
    ]);
  });

  it('keeps usernames that are not numeric, even with an owner profile', async () => {
    const { userProfile, deps } = setup();

    const result = await labelCreatorBuckets(deps, [bucket('elastic', 'u_elastic')]);

    expect(userProfile.bulkGet).not.toHaveBeenCalled();
    expect(userProfile.suggest).not.toHaveBeenCalled();
    expect(result).toStrictEqual([{ key: 'elastic', label: 'elastic', doc_count: 1 }]);
  });

  it('falls back to the username lookup when the owner profile lookup fails', async () => {
    const { userProfile, deps } = setup();
    userProfile.bulkGet.mockRejectedValue(new Error('boom'));
    userProfile.suggest.mockResolvedValue([
      profile('u_jane', { username: '1142639743', full_name: 'Jane Doe' }),
    ]);

    const result = await labelCreatorBuckets(deps, [bucket('1142639743', 'u_jane')]);

    expect(result).toStrictEqual([{ key: '1142639743', label: 'Jane Doe', doc_count: 1 }]);
  });

  it('keeps the username when every profile lookup fails', async () => {
    const { userProfile, deps } = setup();
    userProfile.bulkGet.mockRejectedValue(new Error('boom'));
    userProfile.suggest.mockRejectedValue(new Error('boom'));

    const result = await labelCreatorBuckets(deps, [bucket('1142639743', 'u_jane')]);

    expect(result).toStrictEqual([{ key: '1142639743', label: '1142639743', doc_count: 1 }]);
  });
});
