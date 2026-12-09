/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { AI_AGENT_SESSIONS_STORE_SETTING } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import { isSessionStoreOn } from './setting';

const repositoryWith = (attributes: Record<string, unknown> | Error) => ({
  get: jest.fn(async () => {
    if (attributes instanceof Error) throw attributes;
    return { attributes } as never;
  }),
});

describe('isSessionStoreOn', () => {
  const logger = { warn: jest.fn() };

  it('is on only when the space turned the setting on', async () => {
    const on = repositoryWith({ [AI_AGENT_SESSIONS_STORE_SETTING]: true });
    expect(
      await isSessionStoreOn({ repository: on, namespace: 'demo', kibanaVersion: '9.7.0', logger })
    ).toBe(true);
    expect(on.get).toHaveBeenCalledWith('config', '9.7.0', { namespace: 'demo' });
    expect(
      await isSessionStoreOn({
        repository: repositoryWith({}),
        namespace: 'demo',
        kibanaVersion: '9.7.0',
        logger,
      })
    ).toBe(false);
  });

  it('reads the default space with no namespace, and is off when the config object is missing', async () => {
    const repository = repositoryWith(
      SavedObjectsErrorHelpers.createGenericNotFoundError('config', '9.7.0')
    );
    expect(
      await isSessionStoreOn({ repository, namespace: 'default', kibanaVersion: '9.7.0', logger })
    ).toBe(false);
    expect(repository.get).toHaveBeenCalledWith('config', '9.7.0', { namespace: undefined });
  });

  it('reads the config object core names, which has no version qualifier', async () => {
    const repository = repositoryWith({ [AI_AGENT_SESSIONS_STORE_SETTING]: true });
    expect(
      await isSessionStoreOn({
        repository,
        namespace: 'default',
        kibanaVersion: '9.7.0-SNAPSHOT',
        logger,
      })
    ).toBe(true);
    expect(repository.get).toHaveBeenCalledWith('config', '9.7.0', { namespace: undefined });
  });

  it('warns on a failure that is not a missing object, and is off', async () => {
    logger.warn.mockClear();
    expect(
      await isSessionStoreOn({
        repository: repositoryWith(new Error('boom')),
        namespace: 'demo',
        kibanaVersion: '9.7.0',
        logger,
      })
    ).toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
