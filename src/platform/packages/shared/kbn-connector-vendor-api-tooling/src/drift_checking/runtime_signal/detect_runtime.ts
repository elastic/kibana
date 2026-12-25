/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errorMessage } from '../../emulator/schema/error_message';
import type { VendorApiLog } from '../../shared/common/vendor_api_files';
import { DEFAULT_THRESHOLDS, evaluateRuntime } from './evaluate_runtime';
import type { RunEsql } from './overview_cluster';
import {
  computeRuntimeWindows,
  parseRuntimeRows,
  partialResultReason,
  RUNTIME_QUERY,
  runtimeQueryParams,
} from './runtime_query';
import type { RuntimeReport, RuntimeThresholds } from './runtime_report';

export interface DetectRuntimeOptions {
  readonly runEsql: RunEsql;
  readonly now?: () => Date;
  readonly thresholds?: RuntimeThresholds;
  readonly log: VendorApiLog;
}

/**
 * Reads how spec connectors have been failing in the deployments Elastic runs, and judges each.
 * When the query fails, returns nothing or covers only part of the data, the report is `unavailable`, which says nothing about
 * any connector, so an outage can neither open an issue nor close one.
 */
export const detectRuntime = async ({
  runEsql,
  now = () => new Date(),
  thresholds = DEFAULT_THRESHOLDS,
  log,
}: DetectRuntimeOptions): Promise<RuntimeReport> => {
  const generatedAt = now();
  const { recentStart, baselineStart, windows } = computeRuntimeWindows({ now: generatedAt });
  const unavailable = (error: string): RuntimeReport => ({
    generatedAt: generatedAt.toISOString(),
    status: 'unavailable',
    error,
    windows,
    thresholds,
    connectors: [],
  });

  try {
    const result = await runEsql(RUNTIME_QUERY, runtimeQueryParams({ recentStart, baselineStart }));
    // A failing deployment the query missed would leave the others to look like a recovery.
    const partial = partialResultReason(result);
    if (partial) {
      return unavailable(partial);
    }
    const stats = parseRuntimeRows(result);
    if (stats.length === 0) {
      return unavailable('The metrics query returned no connector executions');
    }
    const connectors = evaluateRuntime(stats, windows, thresholds);
    log.info(
      `Read ${stats.length} sub-action(s): ${connectors.filter(({ outcome }) => outcome === 'finding').length} connector(s) with findings, ${connectors.filter(({ outcome }) => outcome === 'healthy').length} healthy`
    );
    return {
      generatedAt: generatedAt.toISOString(),
      status: 'ok',
      windows,
      thresholds,
      connectors,
    };
  } catch (error) {
    log.warning(`The runtime check is unavailable: ${errorMessage(error)}`);
    return unavailable(errorMessage(error));
  }
};
