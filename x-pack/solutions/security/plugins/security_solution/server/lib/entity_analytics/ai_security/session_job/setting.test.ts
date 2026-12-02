/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AI_AGENT_SESSIONS_SETTING } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import { getSpacesWithAiAgentSessions, isAiAgentSessionsEnabled } from './setting';

const repositoryWith = (attributes: Record<string, unknown> | Error) => ({
  get: jest.fn(async () => {
    if (attributes instanceof Error) throw attributes;
    return { attributes } as never;
  }),
});

describe('isAiAgentSessionsEnabled', () => {
  it('is on only when the space turned the setting on', async () => {
    const on = repositoryWith({ [AI_AGENT_SESSIONS_SETTING]: true });
    expect(
      await isAiAgentSessionsEnabled({ repository: on, namespace: 'demo', kibanaVersion: '9.7.0' })
    ).toBe(true);
    expect(on.get).toHaveBeenCalledWith('config', '9.7.0', { namespace: 'demo' });
    expect(
      await isAiAgentSessionsEnabled({
        repository: repositoryWith({}),
        namespace: 'demo',
        kibanaVersion: '9.7.0',
      })
    ).toBe(false);
  });

  it('reads the default space with no namespace, and is off when the config object is missing', async () => {
    const repository = repositoryWith(new Error('Not found'));
    expect(
      await isAiAgentSessionsEnabled({ repository, namespace: 'default', kibanaVersion: '9.7.0' })
    ).toBe(false);
    expect(repository.get).toHaveBeenCalledWith('config', '9.7.0', { namespace: undefined });
  });
});

describe('getSpacesWithAiAgentSessions', () => {
  const config = (id: string, namespaces: string[], attributes: Record<string, unknown>) => ({
    id,
    namespaces,
    attributes,
  });

  it('lists the spaces whose config for this version has the setting on, the default space included', async () => {
    const repository = {
      find: jest.fn(async () => ({
        saved_objects: [
          config('9.7.0', ['default'], { [AI_AGENT_SESSIONS_SETTING]: true }),
          config('9.7.0', ['gen-v22-off'], { [AI_AGENT_SESSIONS_SETTING]: true }),
          config('9.7.0', ['off'], { [AI_AGENT_SESSIONS_SETTING]: false }),
          config('9.7.0', ['never-set'], {}),
          config('9.6.0', ['old-version'], { [AI_AGENT_SESSIONS_SETTING]: true }),
        ],
      })) as never,
    };
    expect(await getSpacesWithAiAgentSessions({ repository, kibanaVersion: '9.7.0' })).toEqual([
      'default',
      'gen-v22-off',
    ]);
    expect(repository.find).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'config', namespaces: ['*'] })
    );
  });
});
