/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { MAX_HUNT_RETRY_ATTEMPTS } from '../../services/watches/hunt/common/write_hunt_evidence';
import type { RouteDependencies } from '../register_routes';
import { registerWriteHuntEvidenceRoute } from './write_hunt_evidence';

const makeDeps = ({ spaceId = 'default' }: { spaceId?: string } = {}) => {
  const addVersion = jest.fn();
  const router = { versioned: { post: jest.fn().mockReturnValue({ addVersion }) } };
  const logger = loggingSystemMock.createLogger();

  registerWriteHuntEvidenceRoute({
    router: router as unknown as RouteDependencies['router'],
    logger,
    getSpaceId: () => spaceId,
  } as unknown as RouteDependencies);

  const asInternalUser = {
    update: jest.fn().mockResolvedValue({}),
    // The visibility pre-check; by default the report is reachable from the request's space.
    search: jest.fn().mockResolvedValue({ hits: { hits: [{ _id: 'report-1' }] } }),
  };
  const context = {
    alertzero: Promise.resolve({
      subscription: 'available',
      hasRequiredDependencies: true,
      isSpaceSupported: true,
    }),
    core: Promise.resolve({
      elasticsearch: { client: { asInternalUser } },
      uiSettings: { client: { get: jest.fn().mockResolvedValue(true) } },
    }),
  };

  const validateBody = (body: unknown) =>
    addVersion.mock.calls[0][0].validate.request.body(body, {
      ok: (value: unknown) => ({ value }),
      badRequest: (message: string) => ({ error: message }),
    });

  return {
    routeConfig: router.versioned.post.mock.calls[0][0],
    validateBody,
    handler: addVersion.mock.calls[0][1] as (
      context: unknown,
      request: ReturnType<typeof httpServerMock.createKibanaRequest>,
      response: ReturnType<typeof httpServerMock.createResponseFactory>
    ) => Promise<unknown>,
    context,
    asInternalUser,
    logger,
  };
};

const requestFor = (body: Record<string, unknown> = {}) =>
  httpServerMock.createKibanaRequest({
    body: {
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'complete',
      totalHits: 0,
      ...body,
    },
  });

describe('registerWriteHuntEvidenceRoute', () => {
  it('requires write privilege, because it stamps a report as hunted', () => {
    const { routeConfig } = makeDeps();
    expect(routeConfig.security.authz.requiredPrivileges).toEqual(['alertzero_write']);
  });

  it('is an internal route', () => {
    const { routeConfig } = makeDeps();
    expect(routeConfig.access).toBe('internal');
  });

  it('is gated by withAlertZeroEnabled: 404s when the space setting is off, without writing', async () => {
    const { handler, context } = makeDeps();
    const response = httpServerMock.createResponseFactory();
    const gatedContext = {
      ...context,
      core: Promise.resolve({
        elasticsearch: { client: { asInternalUser: { update: jest.fn(), search: jest.fn() } } },
        uiSettings: { client: { get: jest.fn().mockResolvedValue(false) } },
      }),
    };

    await handler(gatedContext, requestFor(), response);

    expect(response.notFound).toHaveBeenCalled();
  });

  it('writes with the internal user client, keyed by the request space', async () => {
    const { handler, context, asInternalUser } = makeDeps({ spaceId: 'hunt-space' });

    await handler(context, requestFor({ runId: 'run-9' }), httpServerMock.createResponseFactory());

    expect(asInternalUser.update).toHaveBeenCalledWith(
      expect.objectContaining({
        index: '.kibana-threat-reports',
        id: 'report-1',
        script: expect.objectContaining({
          params: expect.objectContaining({
            space_id: 'hunt-space',
            last_hunt_run_id: 'run-9',
            last_hunt_status: 'clean',
            last_hunt_event_hit_count: 0,
          }),
        }),
      })
    );
  });

  // The write runs as the internal user, which can reach every space's reports, so the route has
  // to establish that the report belongs to the caller's space before stamping it. The route's
  // privilege only says the caller may write in the space it called from.
  it('404s without writing when the report is not visible in the request space', async () => {
    const { handler, context, asInternalUser } = makeDeps({ spaceId: 'space-a' });
    asInternalUser.search.mockResolvedValue({ hits: { hits: [] } });
    const response = httpServerMock.createResponseFactory();

    await handler(context, requestFor({ reportId: 'other-space-report' }), response);

    expect(response.notFound).toHaveBeenCalled();
    expect(asInternalUser.update).not.toHaveBeenCalled();
  });

  it('checks visibility against the request space plus the global catalog', async () => {
    const { handler, context, asInternalUser } = makeDeps({ spaceId: 'space-a' });

    await handler(context, requestFor(), httpServerMock.createResponseFactory());

    expect(asInternalUser.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: '.kibana-threat-reports',
        query: {
          bool: {
            filter: [{ terms: { space_id: ['space-a', '*'] } }, { ids: { values: ['report-1'] } }],
          },
        },
      })
    );
  });

  it('returns acknowledged: true on success', async () => {
    const { handler, context } = makeDeps();
    const response = httpServerMock.createResponseFactory();

    await handler(context, requestFor(), response);

    expect(response.ok).toHaveBeenCalledWith({
      body: { acknowledged: true, settledByCap: false, keptHit: false, recorded: true },
    });
  });

  it('reports settledByCap when the ledger cap settled a retryable run', async () => {
    const { handler, context, asInternalUser } = makeDeps();
    asInternalUser.update.mockResolvedValue({
      get: { _source: { evidence: [{ space_id: 'default', coverage_pending: false }] } },
    });
    const response = httpServerMock.createResponseFactory();

    await handler(
      context,
      requestFor({ completeness: 'incomplete_retryable', searchedTechniqueIds: ['T1001'] }),
      response
    );

    expect(response.ok).toHaveBeenCalledWith({
      body: { acknowledged: true, settledByCap: true, keptHit: false, recorded: true },
    });
  });

  it('logs and returns a generic 500 when the write fails', async () => {
    const { handler, context, asInternalUser, logger } = makeDeps();
    asInternalUser.update.mockRejectedValue(new Error('index unavailable'));
    const response = httpServerMock.createResponseFactory();

    await handler(context, requestFor(), response);

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('index unavailable'));
    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 500,
      body: { message: 'Failed to write hunt evidence' },
    });
  });
  it('passes the searched technique ids through to the ledger', async () => {
    const { handler, context, asInternalUser } = makeDeps();

    await handler(
      context,
      requestFor({ searchedTechniqueIds: ['T1001', 'T1002'] }),
      httpServerMock.createResponseFactory()
    );

    expect(asInternalUser.update).toHaveBeenCalledWith(
      expect.objectContaining({
        script: expect.objectContaining({
          params: expect.objectContaining({ searched_technique_ids: ['T1001', 'T1002'] }),
        }),
      })
    );
  });

  it('records a retryable run with no hit as ledger-only', async () => {
    const { handler, context, asInternalUser } = makeDeps();

    await handler(
      context,
      requestFor({ completeness: 'incomplete_retryable', searchedTechniqueIds: ['T1001'] }),
      httpServerMock.createResponseFactory()
    );

    expect(asInternalUser.update).toHaveBeenCalledWith(
      expect.objectContaining({
        script: expect.objectContaining({
          params: expect.objectContaining({ stamp: false, coverage_pending: true }),
        }),
      })
    );
  });

  describe('a hunt child that gave up waiting for the coordinator', () => {
    const gaveUpBody = {
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable',
      totalHits: 0,
      gaveUp: true,
    };

    it('accepts gaveUp in the request body', () => {
      const { validateBody } = makeDeps();

      expect(validateBody(gaveUpBody)).toEqual({ value: gaveUpBody });
    });

    it('records the attempt, although the run searched nothing', async () => {
      const { handler, context, asInternalUser } = makeDeps();

      await handler(context, requestFor(gaveUpBody), httpServerMock.createResponseFactory());

      expect(asInternalUser.update).toHaveBeenCalledWith(
        expect.objectContaining({
          script: expect.objectContaining({
            params: expect.objectContaining({
              stamp: false,
              coverage_pending: true,
              count_run: true,
            }),
          }),
        })
      );
    });

    it('ignores a hit and technique ids sent with gaveUp, so a give-up cannot overwrite a result', async () => {
      const { handler, context, asInternalUser } = makeDeps();

      await handler(
        context,
        requestFor({
          ...gaveUpBody,
          hasConfirmedHit: true,
          completeness: 'complete',
          totalHits: 3,
          searchedTechniqueIds: ['T1001'],
          replayedWholeReport: true,
        }),
        httpServerMock.createResponseFactory()
      );

      expect(asInternalUser.update).toHaveBeenCalledWith(
        expect.objectContaining({
          script: expect.objectContaining({
            params: expect.objectContaining({
              stamp: false,
              coverage_pending: true,
              last_hunt_status: 'incomplete',
              last_hunt_event_hit_count: 0,
              searched_technique_ids: [],
              replayed_whole_report: false,
              gave_up: true,
            }),
          }),
        })
      );
    });

    it('reports settledByCap when the attempt retired the report', async () => {
      const { handler, context, asInternalUser } = makeDeps();
      asInternalUser.update.mockResolvedValue({
        get: {
          _source: {
            evidence: [
              {
                space_id: 'default',
                coverage_pending: false,
                hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS,
              },
            ],
          },
        },
      });
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor(gaveUpBody), response);

      expect(response.ok).toHaveBeenCalledWith({
        body: { acknowledged: true, settledByCap: true, keptHit: false, recorded: true },
      });
    });

    it.each([
      ['counted on a report that is not settled', 'updated', true],
      ['hit a report that was already settled', 'noop', false],
    ])('reports recorded when the attempt %s', async (_name, result, recorded) => {
      const { handler, context, asInternalUser } = makeDeps();
      asInternalUser.update.mockResolvedValue({
        result,
        get: {
          _source: {
            evidence: [{ space_id: 'default', coverage_pending: recorded, hunt_retry_count: 1 }],
          },
        },
      });
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor(gaveUpBody), response);

      expect(response.ok).toHaveBeenCalledWith({
        body: { acknowledged: true, settledByCap: false, keptHit: false, recorded },
      });
    });
  });

  it('reports keptHit when the attempt retired a report that keeps an earlier hit', async () => {
    const { handler, context, asInternalUser } = makeDeps();
    asInternalUser.update.mockResolvedValue({
      get: {
        _source: {
          evidence: [
            {
              space_id: 'default',
              coverage_pending: false,
              hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS,
              last_hunt_status: 'hit',
            },
          ],
        },
      },
    });
    const response = httpServerMock.createResponseFactory();

    await handler(
      context,
      requestFor({
        hasConfirmedHit: false,
        completeness: 'incomplete_retryable',
        totalHits: 0,
        gaveUp: true,
      }),
      response
    );

    expect(response.ok).toHaveBeenCalledWith({
      body: { acknowledged: true, settledByCap: true, keptHit: true, recorded: true },
    });
  });

  it('passes the technology check skip detail through, so a no-data skip gets the versioned skip stamp', async () => {
    const { handler, context, asInternalUser } = makeDeps();
    const detail = 'Siemens RUGGEDCOM APE1808. Checked: IOC Hunt found no match in any index.';

    await handler(
      context,
      requestFor({ completeness: 'incomplete_final', technologyGateSkipDetail: detail }),
      httpServerMock.createResponseFactory()
    );

    expect(asInternalUser.update).toHaveBeenCalledWith(
      expect.objectContaining({
        script: expect.objectContaining({
          params: expect.objectContaining({ not_applicable: true, skip_detail: detail }),
        }),
      })
    );
  });

  it('passes the gap reasons through, so an environment gap does not count toward the retry bound', async () => {
    const { handler, context, asInternalUser } = makeDeps();

    await handler(
      context,
      requestFor({
        completeness: 'incomplete_retryable',
        searchedTechniqueIds: ['T1001'],
        retryableReasons: ['index_unavailable'],
      }),
      httpServerMock.createResponseFactory()
    );

    expect(asInternalUser.update).toHaveBeenCalledWith(
      expect.objectContaining({
        script: expect.objectContaining({
          params: expect.objectContaining({ count_run: false }),
        }),
      })
    );
  });
});
