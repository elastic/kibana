/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LockAcquisitionError } from '@kbn/lock-manager';

import { FleetErrorWithStatusCode } from '../../../errors';
import type { Installation } from '../../../types';
import { ElasticsearchAssetType } from '../../../types';
import { appContextService } from '../../app_context';

/** Only existing installations with logs templates can race a columnar toggle. */
export function hasLogsTemplates(installation: Installation): boolean {
  return (
    installation.installed_es?.some(
      ({ type, id }) => type === ElasticsearchAssetType.indexTemplate && /^\.?logs-/.test(id)
    ) ?? false
  );
}

/** Serialize mutations of shared index templates across all spaces for the package. */
export async function withColumnarLock<T>(pkgName: string, run: () => Promise<T>): Promise<T> {
  const locks = appContextService.getLockManagerService();
  if (!locks) throw new Error('Fleet lock manager unavailable');
  try {
    return await locks.withLock(`fleet:columnar:${pkgName}`, run);
  } catch (error) {
    if (error instanceof LockAcquisitionError) {
      throw new FleetErrorWithStatusCode(
        `A package or columnar update is in progress for ${pkgName}. Retry later.`,
        409
      );
    }
    throw error;
  }
}
