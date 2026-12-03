/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { ConnectorTelemetry } from '@kbn/search-connectors';
import { createConnectorTelemetry } from '@kbn/search-connectors';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';

export const registerTelemetryUsageCollector = (
  usageCollection: UsageCollectionSetup,
  log: Logger
): void => {
  const collector = usageCollection.makeUsageCollector<ConnectorTelemetry>({
    type: 'connectors_serverless',
    ...createConnectorTelemetry(log),
  });
  usageCollection.registerCollector(collector);
};
