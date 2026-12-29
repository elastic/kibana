/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import type { ReconcileRulesResponse } from '../../../common/reconcile';
import type { ScopedReconcileRunner } from '../../lib/reconcile/scoped_reconcile_runner';
import type { DetectionAccountService } from '../../lib/service_account/detection_account';
import type { EngineRouteContext } from '../engine_route_context';
import { ReconcileRoute } from './reconcile_route';

describe('ReconcileRoute', () => {
  it('hands the reconciliation and the account request to the Discovery handover, then answers with it', async () => {
    const accountRequest = httpServerMock.createKibanaRequest();
    const reconciliation: ReconcileRulesResponse = { status: 'busy' };
    const response = httpServerMock.createResponseFactory();
    const advanceAfterReconcile = jest.fn(async () => {});
    const route = new ReconcileRoute(
      {
        response,
        availability: { isAvailable: async () => true },
        isSupportedSpace: async () => true,
        getSpaceId: () => 'space-a',
      } as unknown as EngineRouteContext,
      httpServerMock.createKibanaRequest({ method: 'post' }),
      {
        assertServiceAccountActsForSpace: async () => {},
        asDetectionEngineAccount: async ({ fn }: { fn: (request: object) => unknown }) =>
          fn(accountRequest),
      } as unknown as DetectionAccountService,
      { run: async () => reconciliation } as unknown as ScopedReconcileRunner,
      { advanceAfterReconcile }
    );

    await route.handle();

    expect(advanceAfterReconcile.mock.calls).toEqual([
      [
        {
          accountRequest,
          spaceId: 'space-a',
          reconciliation,
          abortSignal: expect.any(AbortSignal),
        },
      ],
    ]);
    expect(response.ok).toHaveBeenCalledWith({ body: reconciliation });
  });
});
