/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegisterEntityMaintainerConfig } from '@kbn/entity-store/server';

import { runRelationshipMaintainer } from '../engine/run_relationship_maintainer';
import { toRelationshipBreakdown } from '../relationship_breakdown';
import type { RelationshipMaintainerTelemetryCollector } from '../types';
import { COMMUNICATES_WITH_INTEGRATION_RELATIONSHIP_CONFIGS } from './configs';

export const communicatesWithMaintainer: RegisterEntityMaintainerConfig = {
  id: 'communicates_with',
  description: 'Computes communicates_with relationships from cloud API and MDM activity events',
  interval: '1d',
  timeout: '1h',
  initialState: {},
  run: async ({
    esClient,
    cpsEsClient,
    logger,
    status,
    crudClient,
    entityMetadataClient,
    relationshipsClient,
    signal,
    telemetry,
  }) => {
    const namespace = status.metadata.namespace;
    logger.info('[communicates_with] Starting run');

    const collector: RelationshipMaintainerTelemetryCollector = {
      sources: [],
      relationshipTypeApplied: {},
      relationshipTypeLinks: {},
      relationshipTypeLinkChanges: {},
    };

    const result = await runRelationshipMaintainer({
      esClient,
      cpsEsClient,
      logger,
      namespace,
      crudClient,
      entityMetadataClient,
      relationshipsClient,
      integrations: COMMUNICATES_WITH_INTEGRATION_RELATIONSHIP_CONFIGS,
      maintainerName: 'communicates_with',
      signal,
      telemetryCollector: collector,
    });

    telemetry.report({
      iterations: result.totalIterations,
      truncated: result.truncated,
      funnel: {
        scanned: result.totalBuckets,
        qualified: result.totalRecords,
        proposed: result.totalRecords, // engine has no distinct proposal phase; echo qualified
        applied: result.totalWritten,
        droppedNotInStore: result.totalNotFound,
        targetIdsNotInStore: result.totalTargetIdsNotInStore,
        failed: result.totalWriteErrors,
        metadataDocsApplied: result.totalMetadataDocsApplied,
        metadataDocsFailed: result.totalMetadataDocsFailed,
      },
      sources: collector.sources,
      // A single relationship type, reported for the ids written, which the funnel does not carry.
      ...toRelationshipBreakdown(collector),
    });

    logger.info(
      `[communicates_with] Completed run: ${result.totalBuckets} buckets, ${result.totalRecords} records, ${result.totalWritten} entities written, ${result.totalTargetIdsNotInStore} targetIdsNotInStore, ${result.totalMetadataDocsApplied} metadata docs appended, ${result.totalMetadataDocsFailed} metadata docs failed`
    );
    return result;
  },
};
