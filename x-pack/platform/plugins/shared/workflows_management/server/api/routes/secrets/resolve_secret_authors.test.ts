/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { SecretMetadata } from '@kbn/secrets';
import { resolveSecretAuthors } from './resolve_secret_authors';

const secretBy = (createdBy: string, updatedBy: string | null): SecretMetadata => ({
  name: 'api_key',
  createdBy,
  createdAt: '2026-11-30T10:00:00.000Z',
  updatedBy,
  updatedAt: '2026-11-30T10:00:00.000Z',
});

describe('resolveSecretAuthors', () => {
  it('looks up each author once with the avatar, and returns only what the list shows of them', async () => {
    const core = coreMock.createStart();
    const avatar = { initials: 'RB', color: '#BADA55', imageUrl: null };
    core.userProfile.bulkGet.mockResolvedValue([
      {
        uid: 'release-bot',
        enabled: true,
        data: { avatar },
        user: { username: 'rbot', full_name: 'Release Bot', email: 'rbot@example.com' },
      },
    ]);
    const authors = await resolveSecretAuthors(
      {
        workflowsService: { getCoreStart: async () => core },
        logger: loggingSystemMock.createLogger(),
      },
      [secretBy('release-bot', 'release-bot'), secretBy('release-bot', null)]
    );

    expect(core.userProfile.bulkGet).toHaveBeenCalledWith({
      uids: new Set(['release-bot']),
      dataPath: 'avatar',
    });
    expect(authors).toStrictEqual([
      {
        uid: 'release-bot',
        user: { username: 'rbot', full_name: 'Release Bot' },
        data: { avatar },
      },
    ]);
  });
});
