/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { createFakeManagement } from '../../trails/__fixtures__/fake_trail_deps';
import type { RouteDependencies } from '../register_routes';
import { setupTrailRoute } from './__fixtures__/trail_route_harness';
import { registerGetTrailByBatchRoute } from './get_trail_by_batch';
import { buildTrailDeps, buildTrailSummaryDeps } from './trail_route_deps';

const { management } = createFakeManagement();

const routeDepsFor = (options: Parameters<typeof setupTrailRoute>[1]) => {
  let captured: RouteDependencies | undefined;
  const harness = setupTrailRoute((deps) => {
    captured = deps;
    registerGetTrailByBatchRoute(deps);
  }, options);
  if (!captured) throw new Error('route dependencies were not captured');
  return { routeDeps: captured, harness };
};

describe('trail route deps', () => {
  it('buildTrailDeps checks workflows management before it reads any other service', async () => {
    const { routeDeps, harness } = routeDepsFor({ management: null, proposalsMissing: true });

    const result = await buildTrailDeps(routeDeps, httpServerMock.createKibanaRequest());

    expect(result).toEqual({ ok: false, message: 'Workflows management is unavailable' });
    expect(harness.getProposalsService).not.toHaveBeenCalled();
    expect(harness.getScopedClient).not.toHaveBeenCalled();
  });

  it('buildTrailDeps does not open the conversations client when proposals are unavailable', async () => {
    const { routeDeps, harness } = routeDepsFor({ management, proposalsMissing: true });

    const result = await buildTrailDeps(routeDeps, httpServerMock.createKibanaRequest());

    expect(result).toEqual({ ok: false, message: 'Proposals is unavailable' });
    expect(harness.getScopedClient).not.toHaveBeenCalled();
    expect(harness.logger.warn).toHaveBeenCalledWith(expect.stringContaining('proposals'));
  });

  it('buildTrailDeps lets a conversations client failure reject so the route maps it to 500', async () => {
    const { routeDeps, harness } = routeDepsFor({ management });
    harness.getScopedClient.mockRejectedValue(new Error('agent builder down'));

    await expect(buildTrailDeps(routeDeps, httpServerMock.createKibanaRequest())).rejects.toThrow(
      'agent builder down'
    );
  });

  it('buildTrailSummaryDeps counts a total of zero when no pending proposal exists', async () => {
    const { routeDeps, harness } = routeDepsFor({ management });
    harness.proposalsService.list.mockResolvedValue({ proposals: [], total: 0 });
    const request = httpServerMock.createKibanaRequest();

    const result = buildTrailSummaryDeps(routeDeps, request);

    if (!result.ok) throw new Error('expected deps');
    await expect(result.deps.countPendingProposals()).resolves.toBe(0);
  });
});
