/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LicenseType } from '@kbn/licensing-types';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import type { MockedLogger } from '@kbn/logging-mocks';
import { BehaviorSubject, EMPTY, Subject } from 'rxjs';
import { checkTaskLicense } from './check_task_license';

describe('checkTaskLicense', () => {
  let licensing: ReturnType<typeof licensingMock.createStart>;
  let logger: MockedLogger;
  let abortController: AbortController;

  const check = () =>
    checkTaskLicense({
      licensing,
      signal: abortController.signal,
      logger,
      runName: 'SLI retention',
    });

  const setLicense = (type: LicenseType) => {
    licensing.license$ = new BehaviorSubject(licensingMock.createLicense({ license: { type } }));
  };

  beforeEach(() => {
    licensing = licensingMock.createStart();
    logger = loggingSystemMock.createLogger();
    abortController = new AbortController();
  });

  it('lets the run proceed with a platinum license', async () => {
    setLicense('platinum');

    await expect(check()).resolves.toBeUndefined();
  });

  it('skips the run with a license below platinum', async () => {
    setLicense('gold');

    await expect(check()).resolves.toEqual({ state: {} });
    expect(logger.debug).toHaveBeenCalledWith(
      'Skipping SLI retention run: a platinum license is required'
    );
  });

  it('fails the run when the license stream ends without a license', async () => {
    licensing.license$ = EMPTY;

    await expect(check()).resolves.toEqual({
      state: {},
      error: new Error(
        'Skipping SLI retention run: the license is not available, the next run will check it again'
      ),
    });
  });

  it('stops waiting for the license when the run is cancelled', async () => {
    licensing.license$ = new Subject();

    const result = check();
    abortController.abort();

    await expect(result).resolves.toEqual({ state: {} });
    expect(logger.debug).toHaveBeenCalledWith(
      'SLI retention run was cancelled while waiting for the license'
    );
  });

  it('does not wait for the license when the run is already cancelled', async () => {
    licensing.license$ = new Subject();
    abortController.abort();

    await expect(check()).resolves.toEqual({ state: {} });
  });
});
