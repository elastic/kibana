/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AI_AGENT_SESSIONS_STORE_SETTING } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import { isSessionStoreOn } from './setting';

const repositoryWith = (attributes: Record<string, unknown> | Error) => ({
  get: jest.fn(async () => {
    if (attributes instanceof Error) throw attributes;
    return { attributes } as never;
  }),
});

describe('isSessionStoreOn', () => {
  it('is on only when the space turned the setting on', async () => {
    const on = repositoryWith({ [AI_AGENT_SESSIONS_STORE_SETTING]: true });
    expect(
      await isSessionStoreOn({ repository: on, namespace: 'demo', kibanaVersion: '9.7.0' })
    ).toBe(true);
    expect(on.get).toHaveBeenCalledWith('config', '9.7.0', { namespace: 'demo' });
    expect(
      await isSessionStoreOn({
        repository: repositoryWith({}),
        namespace: 'demo',
        kibanaVersion: '9.7.0',
      })
    ).toBe(false);
  });

  it('reads the default space with no namespace, and is off when the config object is missing', async () => {
    const repository = repositoryWith(new Error('Not found'));
    expect(
      await isSessionStoreOn({ repository, namespace: 'default', kibanaVersion: '9.7.0' })
    ).toBe(false);
    expect(repository.get).toHaveBeenCalledWith('config', '9.7.0', { namespace: undefined });
  });
});
