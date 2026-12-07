/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { ScopedTickRunner } from '../../lib/engine/scoped_tick_runner';
import { EngineHttpError } from '../../lib/errors/engine_http_error';
import type { RunSummaryStore } from '../../lib/runs/run_summary_store';
import type { DetectionAccountService } from '../../lib/service_account/detection_account';
import type { EngineRouteContext } from '../engine_route_context';
import { TickRoute } from './tick_route';

const createRoute = ({
  account,
  run = jest.fn(),
  write = jest.fn(async () => {}),
}: {
  account: Partial<DetectionAccountService>;
  run?: jest.Mock;
  write?: jest.Mock;
}) => {
  const response = httpServerMock.createResponseFactory();
  const logger = loggingSystemMock.createLogger();
  const route = new TickRoute(
    {
      response,
      availability: { isAvailable: async () => true },
      getSpaceId: () => 'other',
    } as unknown as EngineRouteContext,
    httpServerMock.createKibanaRequest({ body: { skip_backlog: false } }),
    account as DetectionAccountService,
    { run } as unknown as ScopedTickRunner,
    { write } as unknown as Pick<RunSummaryStore, 'write'>,
    logger
  );
  return { route, response, logger, write };
};

const accountActingAs = (accountRequest: object): Partial<DetectionAccountService> => ({
  assertServiceAccountActsForSpace: async () => {},
  asDetectionEngineAccount: (async ({ fn }: { fn: (request: object) => unknown }) =>
    fn(accountRequest)) as unknown as DetectionAccountService['asDetectionEngineAccount'],
});

describe('TickRoute', () => {
  it('stores a refused summary and keeps the status when the space is not set up', async () => {
    const { route, response, write } = createRoute({
      account: {
        assertServiceAccountActsForSpace: async () => {
          throw new EngineHttpError('The space is not set up', 503);
        },
      },
    });

    await route.handle();

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 503,
      body: { message: 'The space is not set up' },
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({
        space_id: 'other',
        status: 'refused',
        error: 'The space is not set up',
        strategies: [],
      })
    );
  });

  it('stores a refused summary when the scope fails before the runner starts', async () => {
    const run = jest.fn(async () => {
      throw new Error('could not fork the scope');
    });
    const { route, write } = createRoute({ account: accountActingAs({}), run });

    await expect(route.handle()).rejects.toThrow('could not fork the scope');

    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'refused', error: 'could not fork the scope' })
    );
  });

  // The runner stores the summary of its own failure; a second one would count the run twice.
  it('stores nothing when the runner itself fails', async () => {
    const run = jest.fn(async ({ onRunnerStart }: { onRunnerStart: () => void }) => {
      onRunnerStart();
      throw new Error('the run failed');
    });
    const { route, write } = createRoute({ account: accountActingAs({}), run });

    await expect(route.handle()).rejects.toThrow('the run failed');

    expect(write).not.toHaveBeenCalled();
  });

  it('answers with the refusal when its summary cannot be stored', async () => {
    const { route, response, logger } = createRoute({
      account: {
        assertServiceAccountActsForSpace: async () => {
          throw new EngineHttpError('Not the detection engine account of this space', 403);
        },
      },
      write: jest.fn(async () => {
        throw new Error('write failed');
      }),
    });

    await route.handle();

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: { message: 'Not the detection engine account of this space' },
    });
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('write failed'));
  });
});
