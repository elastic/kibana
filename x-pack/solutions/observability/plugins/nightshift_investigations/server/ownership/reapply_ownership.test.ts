/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { reapplyOwnership } from './reapply_ownership';

const request = httpServerMock.createKibanaRequest();

const investigation = (id: string, ruleTags: string[], services?: string[]) => ({
  id,
  metadata: { status: 'open', ...(services ? { services } : {}) },
  subjects: [{ type: 'alert', snapshot: { rule_tags: ruleTags } }],
});

describe('reapplyOwnership', () => {
  const teams = [
    {
      slug: 'platform',
      name: 'Platform',
      status: 'confirmed',
      aliases: [],
      history: [],
      services: [{ name: 'shipping', status: 'confirmed' }],
    },
  ];

  const setup = (results: unknown[], stored: Record<string, Record<string, unknown>> = {}) => {
    const patches: Array<[string, Record<string, unknown>]> = [];
    const list = jest.fn().mockResolvedValue({
      results,
      pagination: { total: results.length, page: 1, per_page: 100 },
    });
    const agentBuilder = {
      conversations: {
        getScopedClient: async () => ({
          get: async (id: string) => ({ metadata: stored[id] ?? {} }),
          patchMetadata: async (id: string, patch: Record<string, unknown>) => {
            patches.push([id, patch]);
          },
        }),
      },
    };
    const run = (services?: string[]) =>
      reapplyOwnership({
        request,
        agentBuilder: agentBuilder as never,
        agenticInvestigations: { getInvestigationsClient: () => ({ list }) } as never,
        ownership: { listTeams: async () => teams } as never,
        services,
        logger: loggerMock.create(),
      });
    return { run, list, patches };
  };

  it('gives investigations their services and the team that owns them', async () => {
    const { run, patches } = setup([
      investigation('a', ['service.name:shipping']),
      investigation('b', ['service.name:frontend']),
    ]);

    const result = await run();

    expect(result).toEqual({ examined: 2, updated: 2, skipped_person_set: 0, no_owner: 1 });
    expect(patches).toContainEqual([
      'a',
      expect.objectContaining({
        services: ['shipping'],
        team: 'platform',
        teams: ['platform'],
        team_status: 'confirmed',
      }),
    ]);
    expect(patches).toContainEqual(['b', { services: ['frontend'], routing: 'not_recorded' }]);
  });

  it('only visits investigations of the changed services, and skips a team a person chose', async () => {
    const { run, list, patches } = setup([investigation('a', ['service.name:shipping'])], {
      a: { team: 'sre', team_set_by_person: true },
    });

    const result = await run(['shipping']);

    expect(list).toHaveBeenCalledWith(expect.objectContaining({ service: ['shipping'] }));
    expect(result.skipped_person_set).toBe(1);
    expect(patches.every(([, patch]) => !('team' in patch))).toBe(true);
  });
});
