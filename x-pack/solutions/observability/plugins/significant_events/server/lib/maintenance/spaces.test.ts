/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import type { SignificantEventsServer } from '../../types';
import { requireAllSpaceIds } from './spaces';

/** Decorated as the saved-objects repository decorates a failed Elasticsearch call. */
const makeRepositoryError = (statusCode: number, type: string) => {
  const responseError = new errors.ResponseError({
    statusCode,
    body: { error: { type, reason: `${type} reason` } },
    headers: {},
    warnings: [],
    meta: {} as errors.ResponseError['meta']['meta'],
  });
  return statusCode === 503
    ? SavedObjectsErrorHelpers.decorateEsUnavailableError(responseError)
    : SavedObjectsErrorHelpers.decorateBadRequestError(responseError);
};

/**
 * Each point-in-time finder serves the next entry of `attempts`: the space ids it lists, or the
 * error its first page fails with.
 */
const makeServer = (attempts: Array<string[] | Error>) => {
  const createPointInTimeFinder = jest.fn(() => {
    const attempt = attempts.shift();
    return {
      async *find() {
        if (attempt instanceof Error) {
          throw attempt;
        }
        yield { saved_objects: (attempt ?? []).map((id) => ({ id })) };
      },
      close: jest.fn(),
    };
  });
  const server = {
    core: {
      savedObjects: { createInternalRepository: jest.fn(() => ({ createPointInTimeFinder })) },
    },
    logger: loggerMock.create(),
    spaces: {},
  } as unknown as SignificantEventsServer;
  return { server, createPointInTimeFinder };
};

describe('requireAllSpaceIds', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('retries a listing the saved-objects shard could not serve yet', async () => {
    const { server, createPointInTimeFinder } = makeServer([
      makeRepositoryError(503, 'search_phase_execution_exception'),
      ['space-a'],
    ]);

    // Settled into a value so the rejection is handled before the timers run.
    const outcome = requireAllSpaceIds(server).catch((error: Error) => error);
    await jest.runAllTimersAsync();

    expect(await outcome).toEqual(['default', 'space-a']);
    expect(createPointInTimeFinder).toHaveBeenCalledTimes(2);
    expect(server.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('search_phase_execution_exception')
    );
  });

  it('fails closed without retrying an error that is not transient', async () => {
    const { server, createPointInTimeFinder } = makeServer([
      makeRepositoryError(400, 'illegal_argument_exception'),
      ['space-a'],
    ]);

    const outcome = requireAllSpaceIds(server).catch((error: Error) => error);
    await jest.runAllTimersAsync();

    expect(await outcome).toEqual(new Error('Could not list spaces: illegal_argument_exception'));
    expect(createPointInTimeFinder).toHaveBeenCalledTimes(1);
  });
});
