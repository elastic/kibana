/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { LicenseType } from '@kbn/licensing-types';
import { firstValueFrom, fromEvent, takeUntil } from 'rxjs';

export type TaskLicenseStatus = 'valid' | 'invalid' | 'unavailable' | 'cancelled';

interface CheckTaskLicenseParams {
  licensing: LicensingPluginStart;
  signal: AbortSignal;
  minimumLicenseType?: LicenseType;
}

/** Reads the current license for a task run, without waiting past the run's abort signal. */
export const checkTaskLicense = async ({
  licensing,
  signal,
  minimumLicenseType = 'platinum',
}: CheckTaskLicenseParams): Promise<TaskLicenseStatus> => {
  // fromEvent never fires for a signal aborted before the subscription.
  if (signal.aborted) {
    return 'cancelled';
  }

  const license = await firstValueFrom(
    licensing.license$.pipe(takeUntil(fromEvent(signal, 'abort'))),
    { defaultValue: undefined }
  );
  if (!license) {
    return signal.aborted ? 'cancelled' : 'unavailable';
  }

  return license.hasAtLeast(minimumLicenseType) ? 'valid' : 'invalid';
};
