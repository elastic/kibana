/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext } from 'react';
import type { SeverityThreshold } from '@kbn/ml-server-schemas/embeddables/anomaly_charts';
import type { AnomalyData } from './use_anomaly_data';

/** What the anomaly flyout has loaded, kept while it shows one anomaly after another. */
export interface AnomalyFlyoutCache {
  anomalyData: Map<string, AnomalyData>;
  summaries: Map<string, string>;
}

export const createAnomalyFlyoutCache = (): AnomalyFlyoutCache => ({
  anomalyData: new Map(),
  summaries: new Map(),
});

const AnomalyFlyoutCacheContext = createContext<AnomalyFlyoutCache | undefined>(undefined);

export const AnomalyFlyoutCacheProvider = AnomalyFlyoutCacheContext.Provider;

/** The cache of the open anomaly flyout, or undefined when nothing is cached. */
export const useAnomalyFlyoutCache = (): AnomalyFlyoutCache | undefined =>
  useContext(AnomalyFlyoutCacheContext);

/** Identifies an anomaly, which has one AI summary. */
export const getAnomalyKey = ({
  jobId,
  timestamp,
  endTimestamp,
}: {
  jobId: string;
  timestamp: number;
  endTimestamp: number;
}): string => JSON.stringify([jobId, timestamp, endTimestamp]);

/** Identifies the charts and table of an anomaly, which also depend on the severities and the time range of the page, as it was entered. */
export const getAnomalyDataKey = ({
  jobId,
  timestamp,
  endTimestamp,
  severity,
  timeRange,
}: {
  jobId: string;
  timestamp: number;
  endTimestamp: number;
  severity: SeverityThreshold[];
  timeRange: { from: string; to: string };
}): string =>
  JSON.stringify([
    getAnomalyKey({ jobId, timestamp, endTimestamp }),
    severity,
    timeRange.from,
    timeRange.to,
  ]);
