/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DatasetFieldsLoader, HealthStatusRequest } from './health_status';
import { loadHealthStatus, MAX_HEALTH_DELAY_MS } from './health_status';

const PICK_WORKING = 0;
const PICK_ERROR = 0.5;

const createDatasetsClient = (getFields: DatasetFieldsLoader['getFields'] = jest.fn()) => ({
  getFields,
});

const createRequest = (overrides: Partial<HealthStatusRequest> = {}): HealthStatusRequest => ({
  name: 'logs',
  itemType: 'data_source',
  disabled: false,
  ...overrides,
});

describe('loadHealthStatus', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('resolves disabled immediately without scheduling a delay', async () => {
    const randomSpy = jest.spyOn(Math, 'random');

    await expect(
      loadHealthStatus(
        createRequest({ disabled: true }),
        new AbortController().signal,
        createDatasetsClient()
      )
    ).resolves.toEqual({ status: 'disabled' });
    expect(jest.getTimerCount()).toBe(0);
    expect(randomSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['working', PICK_WORKING],
    ['error', PICK_ERROR],
  ])('resolves %s after the random delay when enabled', async (expected, pick) => {
    const delayFraction = 0.25;
    const delayMs = delayFraction * MAX_HEALTH_DELAY_MS;
    jest.spyOn(Math, 'random').mockReturnValueOnce(pick).mockReturnValueOnce(delayFraction);
    const onResolved = jest.fn();

    const promise = loadHealthStatus(
      createRequest(),
      new AbortController().signal,
      createDatasetsClient()
    ).then(onResolved);

    await jest.advanceTimersByTimeAsync(delayMs - 1);
    expect(onResolved).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    await promise;
    expect(onResolved).toHaveBeenCalledWith({ status: expected });
  });

  it('rejects and clears the timer when aborted', async () => {
    jest.spyOn(Math, 'random').mockReturnValueOnce(PICK_WORKING).mockReturnValueOnce(0.5);
    const abortController = new AbortController();

    const promise = loadHealthStatus(
      createRequest(),
      abortController.signal,
      createDatasetsClient()
    );
    abortController.abort();

    await expect(promise).rejects.toBeDefined();
    expect(jest.getTimerCount()).toBe(0);
  });

  describe('WHEN checking a dataset', () => {
    const datasetRequest = createRequest({ itemType: 'dataset' });

    it('SHOULD be working when the field list loads', async () => {
      const getFields = jest.fn().mockResolvedValue([{ name: '@timestamp', type: 'date' }]);
      const { signal } = new AbortController();

      await expect(
        loadHealthStatus(datasetRequest, signal, createDatasetsClient(getFields))
      ).resolves.toEqual({ status: 'working' });
      expect(getFields).toHaveBeenCalledWith('logs', signal);
    });

    it('SHOULD be an error with the reason when the field list fails to load', async () => {
      const getFields = jest.fn().mockRejectedValue(new Error('Unknown index [logs]'));

      await expect(
        loadHealthStatus(
          datasetRequest,
          new AbortController().signal,
          createDatasetsClient(getFields)
        )
      ).resolves.toEqual({ status: 'error', error: 'Unknown index [logs]' });
    });

    it('SHOULD reject instead of reporting an error when aborted', async () => {
      const abortController = new AbortController();
      const getFields = jest.fn(async () => {
        abortController.abort();
        throw new Error('The user aborted a request.');
      });

      await expect(
        loadHealthStatus(datasetRequest, abortController.signal, createDatasetsClient(getFields))
      ).rejects.toBeDefined();
    });

    it('SHOULD not query a disabled dataset', async () => {
      const getFields = jest.fn();

      await expect(
        loadHealthStatus(
          createRequest({ itemType: 'dataset', disabled: true }),
          new AbortController().signal,
          createDatasetsClient(getFields)
        )
      ).resolves.toEqual({ status: 'disabled' });
      expect(getFields).not.toHaveBeenCalled();
    });
  });
});
