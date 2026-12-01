/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { refreshStaleEaVisionData } from './index_corpus';

const CHECK_INTERVAL_MS = 15 * 60 * 1000;
/** The corpus dates its alerts and scores from the load; older than this, "today" looks empty. */
const MAX_AGE_MS = 3 * 60 * 60 * 1000;

/**
 * EA vision design prototype — keeps the loaded mock data fresh while Kibana runs, as Kibana's own
 * user: a deployment of the prototype shows current data with nobody there to reload it. Does
 * nothing until the data is loaded once (the pages do that on a first visit). Returns the stop.
 */
export const startEaVisionRefresh = (esClient: ElasticsearchClient, rootLogger: Logger) => {
  const logger = rootLogger.get('entityAnalytics.eaVision');
  let isRunning = false;
  const check = async () => {
    if (isRunning) return;
    isRunning = true;
    try {
      await refreshStaleEaVisionData(esClient, MAX_AGE_MS, logger);
    } catch (err) {
      logger.warn(`Failed to refresh the EA vision prototype data: ${err}`);
    } finally {
      isRunning = false;
    }
  };
  // Soon after the start as well: the data of a deployment that was down is stale at once.
  const firstCheck = setTimeout(check, 60 * 1000);
  const interval = setInterval(check, CHECK_INTERVAL_MS);
  return () => {
    clearTimeout(firstCheck);
    clearInterval(interval);
  };
};
