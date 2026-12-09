/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { connectorTelemetrySchema, fetchConnectorTelemetry } from '@kbn/search-connectors';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';
import type { ConnectorStats } from '../../../common/types/connector_stats';

interface Telemetry {
  connectors: ConnectorStats[];
}

export const registerTelemetryUsageCollector = (
  usageCollection: UsageCollectionSetup,
  log: Logger
): void => {
  const collector = usageCollection.makeUsageCollector<Telemetry>({
    type: 'connectors_serverless',
    isReady: () => true,
    schema: connectorTelemetrySchema,
    fetch: ({ esClient }) => fetchConnectorTelemetry(esClient, log),
  });
  usageCollection.registerCollector(collector);
};
