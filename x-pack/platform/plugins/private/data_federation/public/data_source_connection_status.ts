/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiHealthProps } from '@elastic/eui';

export type DataSourceConnectionStatus = 'connected' | 'broken';

/**
 * Temporary mock until the backend exposes connection health for data sources.
 */
export const getMockDataSourceConnectionStatus = (
  dataSourceName: string
): DataSourceConnectionStatus => {
  let hash = 0;

  for (const char of dataSourceName) {
    hash = (hash + char.charCodeAt(0)) % 5;
  }

  return hash === 0 ? 'broken' : 'connected';
};

export type DataSourceConnectionFailureReason = 'authentication' | 'unreachable' | 'permissions';

const MOCK_CONNECTION_FAILURE_REASONS: readonly DataSourceConnectionFailureReason[] = [
  'authentication',
  'unreachable',
  'permissions',
];

/**
 * Temporary mock until the backend reports why a connection failed. Derived from the name so a
 * data source keeps showing the same reason.
 */
export const getMockDataSourceConnectionFailureReason = (
  dataSourceName: string
): DataSourceConnectionFailureReason => {
  let sum = 0;

  for (const char of dataSourceName) {
    sum += char.charCodeAt(0);
  }

  return MOCK_CONNECTION_FAILURE_REASONS[sum % MOCK_CONNECTION_FAILURE_REASONS.length];
};

const MOCK_CONNECTION_CHECKED_MAX_MINUTES_AGO = 55;

/**
 * Temporary mock until the backend reports when a connection was last checked. Derived from the
 * name so a data source keeps the same age (1 to 55 minutes ago) relative to `now`.
 */
export const getMockDataSourceConnectionCheckedAt = (
  dataSourceName: string,
  now: number = Date.now()
): number => {
  let hash = 7;

  for (const char of dataSourceName) {
    hash = (hash * 31 + char.charCodeAt(0)) % 1009;
  }

  const minutesAgo = 1 + (hash % MOCK_CONNECTION_CHECKED_MAX_MINUTES_AGO);
  return now - minutesAgo * 60 * 1000;
};

export const getDataSourceConnectionStatusColor = (
  status: DataSourceConnectionStatus
): EuiHealthProps['color'] => (status === 'connected' ? 'success' : 'danger');

/** How long the mock check pretends to talk to the data source. */
export const MOCK_CONNECTION_CHECK_DELAY_MS = 2000;

/**
 * Temporary mock until Elasticsearch can check a data source connection for us. It resolves to
 * the same status {@link getMockDataSourceConnectionStatus} gives the data source, so a data source
 * keeps its status when it is re-checked, saved again or the page is reloaded.
 */
export const runMockDataSourceConnectionCheck = (
  dataSourceName: string
): Promise<DataSourceConnectionStatus> =>
  new Promise((resolve) => {
    window.setTimeout(() => {
      resolve(getMockDataSourceConnectionStatus(dataSourceName));
    }, MOCK_CONNECTION_CHECK_DELAY_MS);
  });
