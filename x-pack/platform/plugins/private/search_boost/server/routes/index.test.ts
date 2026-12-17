/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import type { DiagnosticResult } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import { kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { SIMULATE_API_PATH } from '../../common/constants';
import type { SimulateResponse } from '../lib/simulate';
import { registerRoutes } from '.';

const DRAFT_RULE = {
  name: 'catalog-draft',
  index_pattern: 'catalog-*',
  boost_profile: 'catalog-fast',
  priority: 1,
};

const SIMULATED: SimulateResponse = {
  indices: {
    'catalog-products': { matches: [{ name: 'catalog-products-first' }] },
    'catalog-archive': { matches: [{ name: DRAFT_RULE.name }], storage_size_in_bytes: 100 },
  },
};

const setup = (
  simulate: (params: unknown, options?: { signal?: AbortSignal }) => Promise<unknown>
) => {
  const router = httpServiceMock.createRouter();
  registerRoutes(router);
  const route = router.post.mock.calls.find(([{ path }]) => path === SIMULATE_API_PATH);
  if (!route) {
    throw new Error('Expected the route that simulates a rule or profile');
  }
  const [, handler] = route;

  const core = coreMock.createRequestHandlerContext();
  core.elasticsearch.client.asCurrentUser.transport.request.mockImplementation(simulate as never);

  const aborted$ = new Subject<void>();
  const callSimulate = (body: object) => {
    const request = httpServerMock.createKibanaRequest({ method: 'post', body });
    Object.defineProperty(request, 'events', { value: { ...request.events, aborted$ } });
    return handler(
      coreMock.createCustomRequestHandlerContext({ core }),
      request,
      kibanaResponseFactory
    );
  };
  return { callSimulate, aborted$, core };
};

describe('POST a boost simulation', () => {
  it('names the rule that outranks a simulated rule on each target', async () => {
    const { callSimulate } = setup(async () => SIMULATED);

    const response = await callSimulate({ rule: DRAFT_RULE });

    expect(response.status).toBe(200);
    expect(response.payload).toEqual({
      periodSizes: undefined,
      storageSizes: { 'catalog-archive': 100 },
      outrankedByRuleNames: { 'catalog-products': 'catalog-products-first' },
    });
  });

  it('names no outranking rules when simulating a profile', async () => {
    const { callSimulate } = setup(async () => SIMULATED);

    const response = await callSimulate({ profile: { name: 'catalog-fast', type: 'indices' } });

    expect(response.payload).toMatchObject({ outrankedByRuleNames: {} });
  });

  it('simulates a profile with only its public fields', async () => {
    const simulate = jest.fn(async () => SIMULATED);
    const { callSimulate, core } = setup(simulate);
    core.elasticsearch.client.asInternalUser.cluster.getSettings.mockResolvedValue({
      defaults: {
        serverless: {
          search: {
            boost_profile: {
              restrictions: { public: ['indices.min_boost', 'indices.max_boost'], read_only: [] },
            },
          },
        },
      },
    } as never);

    await callSimulate({
      profile: { name: 'catalog-fast', type: 'indices', min_boost: 1, max_boost: 3, prewarm: true },
    });

    expect(simulate).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { profile: { name: 'catalog-fast', type: 'indices', min_boost: 1, max_boost: 3 } },
      }),
      expect.anything()
    );
  });

  it('simulates a data streams profile with only its public period fields', async () => {
    const simulate = jest.fn(async () => SIMULATED);
    const { callSimulate, core } = setup(simulate);
    core.elasticsearch.client.asInternalUser.cluster.getSettings.mockResolvedValue({
      defaults: {
        serverless: {
          search: {
            boost_profile: {
              restrictions: {
                public: ['data_streams.recent.min_boost', 'data_streams.recent.max_boost'],
                read_only: ['data_streams.recent.max_age'],
              },
            },
          },
        },
      },
    } as never);

    await callSimulate({
      profile: {
        name: 'logs',
        type: 'data_streams',
        recent: { min_boost: 2, max_boost: 19, max_age: '12h' },
        background: { min_boost: 1, max_boost: 2 },
      },
    });

    expect(simulate).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          profile: { name: 'logs', type: 'data_streams', recent: { min_boost: 2, max_boost: 19 } },
        },
      }),
      expect.anything()
    );
  });

  it('names the rule that a simulated rule ties with', async () => {
    const { callSimulate } = setup(async () => {
      throw new errors.ResponseError({
        statusCode: 400,
        body: {
          error: {
            type: 'illegal_argument_exception',
            reason: `boost rule [${DRAFT_RULE.name}] with index_pattern [catalog-*], boost_profile [catalog-fast] and priority [1] conflicts with existing boost rule [catalog-wide] with index_pattern [catalog-*], boost_profile [catalog-fast] and priority [1]`,
          },
        },
        headers: {},
        warnings: [],
        meta: {} as DiagnosticResult['meta'],
      });
    });

    const response = await callSimulate({ rule: DRAFT_RULE });

    expect(response.status).toBe(400);
    expect(response.payload).toMatchObject({
      attributes: { code: 'priority_tie', tiedRuleName: 'catalog-wide' },
    });
  });

  it('stops the simulation in Elasticsearch, without an error, when the browser drops it', async () => {
    let markStarted: (signal?: AbortSignal) => void = () => {};
    const started = new Promise<AbortSignal | undefined>((resolve) => (markStarted = resolve));
    const { callSimulate, aborted$ } = setup(
      (_params, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () =>
            reject(new errors.RequestAbortedError('Request aborted'))
          );
          markStarted(options?.signal);
        })
    );

    const pending = callSimulate({ rule: DRAFT_RULE });
    const signal = await started;
    aborted$.next();
    const response = await pending;

    expect(signal?.aborted).toBe(true);
    expect(response.status).toBe(499);
  });
});
