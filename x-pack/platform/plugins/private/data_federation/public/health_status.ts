/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DatasetsClient } from './datasets_client';
import { getFlyoutSaveErrorMessage } from './get_flyout_save_error_message';

export type HealthStatus = 'working' | 'error' | 'disabled';

export type HealthItemType = 'dataset' | 'data_source';

export interface HealthResult {
  status: HealthStatus;
  /** Why the check failed, when it reports one. */
  error?: string;
}

export interface HealthStatusRequest {
  name: string;
  itemType: HealthItemType;
  disabled: boolean;
}

export type DatasetFieldsLoader = Pick<DatasetsClient, 'getFields'>;

const ENABLED_HEALTH_STATUSES = ['working', 'error'] as const;

export const MAX_HEALTH_DELAY_MS = 2000;

const pickRandomEnabledHealthStatus = (): HealthStatus =>
  ENABLED_HEALTH_STATUSES[Math.floor(Math.random() * ENABLED_HEALTH_STATUSES.length)];

const waitFor = (delayMs: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timeoutId = setTimeout(resolve, delayMs);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timeoutId);
        reject(signal.reason);
      },
      { once: true }
    );
  });

const loadDatasetHealthStatus = async (
  name: string,
  signal: AbortSignal,
  datasetsClient: DatasetFieldsLoader
): Promise<HealthResult> => {
  try {
    await datasetsClient.getFields(name, signal);
    return { status: 'working' };
  } catch (error) {
    if (signal.aborted) {
      throw signal.reason;
    }
    return { status: 'error', error: getFlyoutSaveErrorMessage(error) };
  }
};

/**
 * Resolves the health of a dataset or data source. Disabled items resolve immediately. A dataset is
 * `working` when its field list loads (`FROM {name} | LIMIT 0`) and `error`, with the reason, otherwise. A data source
 * resolves to a random `working` or `error` status after up to {@link MAX_HEALTH_DELAY_MS}.
 */
export const loadHealthStatus = async (
  { name, itemType, disabled }: HealthStatusRequest,
  signal: AbortSignal,
  datasetsClient: DatasetFieldsLoader
): Promise<HealthResult> => {
  if (disabled) {
    return { status: 'disabled' };
  }

  if (itemType === 'dataset') {
    return loadDatasetHealthStatus(name, signal, datasetsClient);
  }

  const status = pickRandomEnabledHealthStatus();
  await waitFor(Math.random() * MAX_HEALTH_DELAY_MS, signal);
  return { status };
};
