/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { RunResult } from '@kbn/task-manager-plugin/server/task';
import { upperFirst } from 'lodash';
import { firstValueFrom, fromEvent, takeUntil } from 'rxjs';

interface CheckTaskLicenseParams {
  licensing: LicensingPluginStart;
  signal: AbortSignal;
  logger: Logger;
  // Run name as it reads mid-sentence in the log and error messages, e.g. 'SLI retention'.
  runName: string;
}

/**
 * Checks for a platinum license before a task run, without waiting past the run's abort signal.
 * Returns the result to end the run with, or undefined when the run can proceed.
 */
export const checkTaskLicense = async ({
  licensing,
  signal,
  logger,
  runName,
}: CheckTaskLicenseParams): Promise<RunResult | undefined> => {
  const cancelled = (): RunResult => {
    logger.debug(`${upperFirst(runName)} run was cancelled while waiting for the license`);
    return { state: {} };
  };

  // fromEvent never fires for a signal aborted before the subscription.
  if (signal.aborted) {
    return cancelled();
  }

  const license = await firstValueFrom(
    licensing.license$.pipe(takeUntil(fromEvent(signal, 'abort'))),
    { defaultValue: undefined }
  );
  if (!license) {
    if (signal.aborted) {
      return cancelled();
    }
    return {
      state: {},
      error: new Error(
        `Skipping ${runName} run: the license is not available, the next run will check it again`
      ),
    };
  }

  if (!license.hasAtLeast('platinum')) {
    logger.debug(`Skipping ${runName} run: a platinum license is required`);
    return { state: {} };
  }

  return undefined;
};
