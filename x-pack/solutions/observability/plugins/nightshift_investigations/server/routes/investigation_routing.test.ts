/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseTeamRoles } from '@kbn/agentic-investigations-plugin/common';
import { setupOwnership } from '../ownership/ownership_test_utils';
import { investigationRoutingRoutes } from './investigation_routing';

type Handler = (resources: unknown) => Promise<unknown>;
const route = (endpoint: keyof typeof investigationRoutingRoutes) =>
  investigationRoutingRoutes[endpoint] as unknown as {
    handler: Handler;
    params: { safeParse: (value: unknown) => { success: boolean } };
  };

const setup = (initial: Record<string, unknown> = {}) => {
  let metadata = { ...initial };
  const ownership = setupOwnership();
  ownership.seed({
    teams: [
      { slug: 'web', name: 'Web', status: 'accepted', aliases: [], history: [], services: [] },
      { slug: 'pay', name: 'Payments', status: 'accepted', aliases: [], history: [], services: [] },
    ],
  });
  const conversations = {
    get: jest.fn(async () => ({ metadata })),
    patchMetadata: jest.fn(async (_id: string, patch: Record<string, unknown>) => {
      metadata = { ...metadata, ...patch };
    }),
  };
  const getRoutingDeps = async (request: unknown) => ({
    conversations,
    ownership: { ...ownership.client, getFallbackTeam: async () => undefined },
    request,
    alertServices: async () => [],
  });
  return { getRoutingDeps, metadata: () => metadata };
};

describe('POST /internal/nightshift/investigations/{id}/_affected', () => {
  const endpoint = 'POST /internal/nightshift/investigations/{id}/_affected';

  it('adds and removes affected teams on the investigation', async () => {
    const { getRoutingDeps, metadata } = setup({ team: 'web', teams: ['web'] });

    await expect(
      route(endpoint).handler({
        request: { spaceId: 'default' },
        params: { path: { id: 'c1' }, body: { add: ['pay'] } },
        getRoutingDeps,
      })
    ).resolves.toEqual({ acknowledged: true });
    expect(metadata().affected_teams).toEqual(['pay']);
    expect(parseTeamRoles(metadata().team_roles as string[])).toEqual([
      expect.objectContaining({ team_id: 'pay', name: 'Payments', role: 'affected' }),
    ]);

    await route(endpoint).handler({
      request: { spaceId: 'default' },
      params: { path: { id: 'c1' }, body: { remove: ['pay'] } },
      getRoutingDeps,
    });
    expect(metadata()).toMatchObject({ affected_teams: [], removed_teams: ['pay'] });
  });

  it('answers 404 when investigations are not available', async () => {
    await expect(
      route(endpoint).handler({
        request: { spaceId: 'default' },
        params: { path: { id: 'c1' }, body: { add: ['pay'] } },
        getRoutingDeps: async () => undefined,
      })
    ).rejects.toMatchObject({ output: { statusCode: 404 } });
  });

  it('asks for at least one team to add or remove', () => {
    const { params } = route(endpoint);
    expect(params.safeParse({ path: { id: 'c1' }, body: {} }).success).toBe(false);
    expect(params.safeParse({ path: { id: 'c1' }, body: { add: ['pay'] } }).success).toBe(true);
  });
});

describe('POST /internal/nightshift/investigations/{id}/_services', () => {
  const endpoint = 'POST /internal/nightshift/investigations/{id}/_services';

  it('sets the causal and impacted services on the investigation', async () => {
    const { getRoutingDeps, metadata } = setup({ team: 'web', teams: ['web'] });

    await expect(
      route(endpoint).handler({
        request: { spaceId: 'default' },
        params: { path: { id: 'c1' }, body: { causal: ['postgres'], impacted: ['checkout'] } },
        getRoutingDeps,
      })
    ).resolves.toEqual({ acknowledged: true });
    expect(metadata()).toMatchObject({
      causal_services: ['postgres'],
      impacted_services: ['checkout'],
      services: ['checkout', 'postgres'],
      team: 'web',
    });
  });

  it('answers 404 when investigations are not available', async () => {
    await expect(
      route(endpoint).handler({
        request: { spaceId: 'default' },
        params: { path: { id: 'c1' }, body: { causal: [], impacted: [] } },
        getRoutingDeps: async () => undefined,
      })
    ).rejects.toMatchObject({ output: { statusCode: 404 } });
  });

  it('needs both lists, which may be empty', () => {
    const { params } = route(endpoint);
    expect(params.safeParse({ path: { id: 'c1' }, body: { impacted: [] } }).success).toBe(false);
    expect(
      params.safeParse({ path: { id: 'c1' }, body: { causal: [], impacted: [] } }).success
    ).toBe(true);
  });
});
