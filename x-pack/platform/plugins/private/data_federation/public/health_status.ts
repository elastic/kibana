/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type HealthStatus = 'working' | 'error' | 'disabled';

export type HealthItemType = 'dataset' | 'data_source';

export interface HealthStatusRequest {
  name: string;
  itemType: HealthItemType;
  disabled: boolean;
}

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

/**
 * Resolves the health of a dataset or data source. Disabled items resolve immediately; enabled
 * items resolve to a random `working` or `error` status after up to {@link MAX_HEALTH_DELAY_MS}.
 */
export const loadHealthStatus = async (
  { disabled }: HealthStatusRequest,
  signal: AbortSignal
): Promise<HealthStatus> => {
  if (disabled) {
    return 'disabled';
  }

  const status = pickRandomEnabledHealthStatus();
  await waitFor(Math.random() * MAX_HEALTH_DELAY_MS, signal);
  return status;
};
