/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EMPTY_SCAN_COUNTS,
  type ConnectorScans,
  type ScanSource,
  type SourceScanStatus,
} from '@kbn/nightshift-investigations-plugin/common';

export const makeScan = (
  overrides: Partial<Omit<SourceScanStatus, 'counts'>> & {
    counts?: Partial<SourceScanStatus['counts']>;
  } = {}
): SourceScanStatus => {
  const { counts, ...rest } = overrides;
  return {
    scan_id: 'scan-1',
    source: 'github',
    connector_id: 'gh',
    connector_name: 'GitHub',
    state: 'done',
    truncated: false,
    started_at: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
    finished_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    ...rest,
    counts: { ...EMPTY_SCAN_COUNTS, teams: 53, services: 417, ...counts },
  };
};

export const makeConnectorScans = (
  latest: SourceScanStatus,
  source: ScanSource = latest.source
): ConnectorScans => ({
  source,
  connector_id: latest.connector_id,
  connector_name: latest.connector_name,
  latest,
  history: [],
});
