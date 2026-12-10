/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { crudRoutes } from './streams/crud/route';
import { enablementRoutes } from './streams/enablement/route';
import { managementRoutes } from './streams/management/route';
import { internalSchemaRoutes } from './internal/streams/schema/route';
import { internalProcessingRoutes } from './internal/streams/processing/route';
import { ingestRoutes } from './streams/ingest/route';
import { unitRoutes } from './streams/unit/route';
import { componentRoutes } from './streams/components/route';
import { internalLifecycleRoutes } from './internal/streams/lifecycle/route';
import { contentRoutes } from './content/route';
import { internalCrudRoutes } from './internal/streams/crud/route';
import { internalManagementRoutes } from './internal/streams/management/route';
import { failureStoreRoutes } from './internal/streams/failure_store/route';
import { internalIngestRoutes } from './internal/streams/ingest/route';
import { connectorRoutes } from './internal/connectors/route';
import { docCountsRoutes } from './streams/doc_counts/route';
import { storageStatsRoutes } from './streams/storage_stats/route';
import { attachmentRoutes } from './attachments/route';
import { internalAttachmentRoutes } from './internal/attachments/route';
import { timeSeriesRoutes } from './internal/streams/time_series/route';
import { internalSourceRoutes } from './internal/streams/sources/route';
import { internalDestinationRoutes } from './internal/streams/destinations/route';
import { entityCentricLabRoutes } from './internal/entity_centric_lab/seed_k8s_data';

export const streamsRouteRepository = {
  // internal APIs
  ...internalCrudRoutes,
  ...internalManagementRoutes,
  ...internalSchemaRoutes,
  ...internalLifecycleRoutes,
  ...internalProcessingRoutes,
  ...failureStoreRoutes,
  ...timeSeriesRoutes,
  ...internalIngestRoutes,
  ...internalSourceRoutes,
  ...internalDestinationRoutes,
  ...unitRoutes,
  ...componentRoutes,
  ...connectorRoutes,
  ...internalAttachmentRoutes,
  ...storageStatsRoutes,
  ...entityCentricLabRoutes,
  // public APIs
  ...docCountsRoutes,
  ...crudRoutes,
  ...enablementRoutes,
  ...managementRoutes,
  ...ingestRoutes,
  ...contentRoutes,
  ...attachmentRoutes,
};

export type StreamsRouteRepository = typeof streamsRouteRepository;
