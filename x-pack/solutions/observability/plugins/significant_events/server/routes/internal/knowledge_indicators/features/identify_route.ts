/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import type { Logger } from '@kbn/logging';
import { z, lazySchema } from '@kbn/zod/v4';
import { resolveNightshiftModelForRequest, type InferenceDocument } from '@kbn/nightshift-ai';
import { MAX_ID_LENGTH } from '@kbn/significant-events-schema';
import { isInferenceProviderError } from '@kbn/inference-common';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { createServerRoute } from '../../../create_server_route';
import { assertNotPaused } from '../../../utils/assert_not_paused';
import { assertSignificantEventsAccess } from '../../../utils/assert_significant_events_access';
import { getRequestAbortSignal } from '../../../utils/get_request_abort_signal';
import { formatInferenceProviderError } from '../../../utils/create_connector_sse_error';
import {
  MS_PER_DAY,
  buildTelemetry,
  isFeatureIdentificationCanceled,
  toFeatureIdentificationFailureCode,
  identifyInferredFeatures,
  identifyComputedFeatures,
  MAX_INFERENCE_DOCUMENTS_BYTES,
  MAX_INFERENCE_DOCUMENT_BYTES,
  MAX_INFERENCE_DOCUMENT_FIELDS,
  MAX_ENTITY_FILTERS,
  MAX_INFERENCE_FIELD_NAME_LENGTH,
  prepareInferredSampling,
} from '../../../../lib/significant_events/features';
import { shouldIdentifyFeatures } from '../../../../lib/significant_events/features/should_identify_features';
import type { SyncWorkflowService } from '../../../../lib/workflows/sync_workflow';
import type { SignificantEventsMaintenanceService } from '../../../../lib/maintenance/maintenance_service';
import { stateBlocksNewActivity } from '../../../../../common/maintenance/state_machine';
import { sourceToAnalysisTarget } from '../../../../lib/significant_events/source_to_analysis_target';
import { installFeatureIdentificationAgent } from '../../../../agent_builder/agents/feature_identification';
import { getWorkflowExecutionIdFromRequest } from '../../../../lib/telemetry/ebt/workflow_execution_id';
import { trackTelemetryBestEffort } from '../../../../lib/telemetry/track_telemetry_best_effort';
import { createSignificantEventsAvailability } from '../../../../agent_builder/tools/significant_events_availability';
import { getSourceWriteConflictReason } from '../../../../lib/errors/source_write_conflict_error';
import { isIndexNotFoundError } from '../../../../lib/significant_events/latest_source_query';
import {
  buildMetricsSourceQuery,
  getMetricsDatasets,
  identifyMetricsEntities,
} from '../../../../lib/significant_events/metrics/identify_metrics_entities';
import {
  buildMeasurementDefinitions,
  getApplicableSignalTemplates,
  isMetricsTypeKnowledgeIndicator,
} from '../../../../lib/significant_events/metrics/signals/build_measurement_definitions';
import { checkSignalFields } from '../../../../lib/significant_events/metrics/signals/check_signal_fields';
import { runDefinitionPreviews } from '../../../../lib/significant_events/metrics/signals/run_definition_previews';
import { SIGNAL_TEMPLATES } from '../../../../lib/significant_events/metrics/signals/signal_templates';

const getSerializedByteLength = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value), 'utf8');

const formatIdentificationFailure = (
  kind: 'Inferred' | 'Computed',
  sourceId: string,
  error: unknown
): string =>
  `${kind} feature identification failed for source [${sourceId}]: ${
    error instanceof Error ? error.message : String(error)
  }`;

const logIdentificationFailure = (
  logger: Logger,
  kind: 'Inferred' | 'Computed',
  sourceId: string,
  error: unknown
): void => {
  const message = formatIdentificationFailure(kind, sourceId, error);
  // A refused source write is the expected outcome of a concurrent write or a source edit.
  if (getSourceWriteConflictReason(error)) {
    logger.warn(message);
    return;
  }
  logger.error(message);
};

const inferenceDocumentSchema: z.ZodType<InferenceDocument> = z
  .object({
    _id: z.string().max(MAX_ID_LENGTH).optional(),
    fields: z
      .record(z.string().max(MAX_INFERENCE_FIELD_NAME_LENGTH), z.unknown())
      .refine((fields) => Object.keys(fields).length <= MAX_INFERENCE_DOCUMENT_FIELDS, {
        message: `Documents cannot contain more than ${MAX_INFERENCE_DOCUMENT_FIELDS} fields`,
      }),
  })
  .refine((document) => getSerializedByteLength(document) <= MAX_INFERENCE_DOCUMENT_BYTES, {
    message: `Documents cannot exceed ${MAX_INFERENCE_DOCUMENT_BYTES} serialized bytes`,
  });

const inferenceDocumentsSchema = z
  .array(inferenceDocumentSchema)
  .min(1)
  .max(100)
  .refine((documents) => getSerializedByteLength(documents) <= MAX_INFERENCE_DOCUMENTS_BYTES, {
    message: `Documents cannot exceed ${MAX_INFERENCE_DOCUMENTS_BYTES} serialized bytes in aggregate`,
  });

// Best-effort bootstrap of the standalone KI sync (groundedness) sweep workflow of the
// request space, which runs under a request whose API key can schedule the workflow trigger.
// Only the inferred route bootstraps: it runs at least once per identification
// pass and always precedes computed identification, so hooking it covers every
// path. Idempotent and non-blocking — a failure here must never fail extraction.
const bootstrapSyncWorkflow = async ({
  syncWorkflowService,
  maintenanceService,
  request,
  logger,
}: {
  syncWorkflowService: SyncWorkflowService | undefined;
  maintenanceService: SignificantEventsMaintenanceService;
  request: Parameters<SyncWorkflowService['ensureEnabled']>[0]['request'];
  logger: { warn: (message: string) => void };
}): Promise<void> => {
  if (!syncWorkflowService) {
    return;
  }
  try {
    const state = await maintenanceService.getState({ request });
    if (stateBlocksNewActivity(state)) {
      return;
    }
    await syncWorkflowService.ensureEnabled({ request, spaceId: request.spaceId });
  } catch (error) {
    logger.warn(
      `Failed to ensure KI sync workflow is enabled: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
};

const prepareInferredSamplingRoute = createServerRoute({
  endpoint: 'POST /internal/streams/{sourceId}/features/_identify/inferred/prepare',
  options: {
    access: 'internal',
    summary: 'Sample documents for one inferred feature identification iteration',
    timeout: { idleSocket: 300_000 },
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage],
    },
  },
  params: lazySchema(() =>
    z.object({
      path: z.object({ sourceId: z.string().max(MAX_ID_LENGTH) }),
      body: z.object({
        start: z.number().optional(),
        end: z.number().optional(),
        runId: z.string().max(MAX_ID_LENGTH).optional(),
        iteration: z.number().int().min(1).optional(),
        sampleSize: z.number().int().min(1).max(100),
        entityFilteredRatio: z.number().min(0).max(1),
        diverseRatio: z.number().min(0).max(1),
        maxEntityFilters: z.number().int().min(1).max(MAX_ENTITY_FILTERS),
        samplingTimeoutMs: z.number().int().min(1_000).max(240_000),
      }),
    })
  ),
  handler: async ({ params, request, getScopedClients, server, logger, maintenanceService }) => {
    const scopedClients = await getScopedClients({ request });
    const { streamDataEsClient, sourcesClient, licensing } = scopedClients;

    await assertSignificantEventsAccess({ server, licensing });
    await assertNotPaused({ maintenanceService, request });

    const { sourceId } = params.path;
    const routeLogger = logger.get('features_identification', 'prepare', sourceId);
    const now = Date.now();
    const {
      start = now - MS_PER_DAY,
      end = now,
      runId,
      iteration = 1,
      sampleSize,
      entityFilteredRatio,
      diverseRatio,
      maxEntityFilters,
      samplingTimeoutMs,
    } = params.body;
    const resolvedRunId = runId?.trim() || uuidv4();

    const { source } = await sourcesClient.get(sourceId);
    const kiClient = await scopedClients.getKnowledgeIndicatorClient(source);

    return prepareInferredSampling({
      esClient: streamDataEsClient,
      kiClient,
      sourceId: source.id,
      samplingSource: source.view_name,
      start,
      end,
      runId: resolvedRunId,
      logger: routeLogger,
      sampleSize,
      entityFilteredRatio,
      diverseRatio,
      maxEntityFilters,
      iteration,
      samplingTimeoutMs,
    });
  },
});

const identifyInferredFeaturesRoute = createServerRoute({
  endpoint: 'POST /internal/streams/{sourceId}/features/_identify/inferred',
  options: {
    access: 'internal',
    summary: 'Run LLM inference and reconcile KI features for one iteration',
    timeout: { idleSocket: 300_000 },
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage],
    },
  },
  params: lazySchema(() =>
    z.object({
      path: z.object({ sourceId: z.string().max(MAX_ID_LENGTH) }),
      body: z.object({
        connectorId: z.string().max(MAX_ID_LENGTH).optional(),
        runId: z.string().max(MAX_ID_LENGTH).optional(),
        parentWorkflowExecutionId: z.string().max(MAX_ID_LENGTH).optional(),
        iteration: z.number().optional(),
        documents: inferenceDocumentsSchema,
        samplingTelemetry: z.object({
          totalFilters: z.number().int().min(0),
          filtersCapped: z.boolean(),
          hasFilteredDocuments: z.boolean(),
        }),
        maxExcludedFeaturesInPrompt: z.number().int().min(0).max(50),
        maxPreviouslyIdentifiedFeatures: z.number().optional(),
      }),
    })
  ),
  handler: async ({
    params,
    request,
    getScopedClients,
    server,
    logger,
    telemetry,
    syncWorkflowService,
    maintenanceService,
  }) => {
    const scopedClients = await getScopedClients({ request });
    const { scopedClusterClient, sourcesClient, inferenceClient, licensing } = scopedClients;

    await assertSignificantEventsAccess({ server, licensing });
    await assertNotPaused({ maintenanceService, request });

    const { sourceId } = params.path;
    const routeLogger = logger.get('features_identification', 'inferred', sourceId);
    const now = Date.now();
    const {
      connectorId: connectorIdOverride,
      runId,
      iteration,
      documents,
      samplingTelemetry,
      maxExcludedFeaturesInPrompt,
      maxPreviouslyIdentifiedFeatures,
    } = params.body;
    const workflowExecutionId = getWorkflowExecutionIdFromRequest(request);
    const parentWorkflowExecutionId = params.body.parentWorkflowExecutionId?.trim();
    const workflowProvenance = {
      workflow_execution_id: workflowExecutionId,
      parent_workflow_execution_id: parentWorkflowExecutionId,
    };
    const resolvedRunId = runId?.trim() || uuidv4();
    const { totalFilters, filtersCapped, hasFilteredDocuments } = samplingTelemetry;

    const [connectorId, { source }] = await Promise.all([
      resolveNightshiftModelForRequest({
        request,
        inference: server.inference,
        savedObjects: server.core.savedObjects,
        uiSettings: server.core.uiSettings,
        step: 'kiExtraction',
        requestedId: connectorIdOverride,
      }),
      sourcesClient.get(sourceId),
    ]);
    const kiClient = await scopedClients.getKnowledgeIndicatorClient(source);

    // Startup installs the agent in the default space only, and onboarding runs in the space of
    // the request. Without this every iteration outside the default space fails on a missing agent.
    if (server.agentBuilder) {
      await installFeatureIdentificationAgent({
        agentBuilder: server.agentBuilder,
        spaceId: request.spaceId,
        availability: createSignificantEventsAvailability({ server, logger: routeLogger }),
      });
    }

    const signal = getRequestAbortSignal(request);

    try {
      const result = await identifyInferredFeatures({
        esClient: scopedClusterClient.asCurrentUser,
        kiClient,
        agentBuilder: server.agentBuilder,
        request,
        connectorId,
        logger: routeLogger,
        signal,
        sourceId: source.id,
        runId: resolvedRunId,
        documents,
        totalFilters,
        filtersCapped,
        hasFilteredDocuments,
        iteration,
        tuning: {
          maxExcludedFeaturesInPrompt,
          maxPreviouslyIdentifiedFeatures,
        },
        trackFeaturesIdentified: (data) =>
          trackTelemetryBestEffort({
            logger: routeLogger,
            description: 'features identified telemetry',
            track: () =>
              telemetry.trackFeaturesIdentified(
                {
                  ...data,
                  ...workflowProvenance,
                },
                request
              ),
          }),
      });

      await bootstrapSyncWorkflow({
        syncWorkflowService,
        maintenanceService,
        request,
        logger: routeLogger,
      });

      return { ...result, connectorId };
    } catch (error) {
      const canceled = isFeatureIdentificationCanceled(error, signal);

      if (canceled) {
        routeLogger.debug(`Inferred feature identification canceled for source [${sourceId}]`);
      } else {
        logIdentificationFailure(routeLogger, 'Inferred', sourceId, error);
      }

      trackTelemetryBestEffort({
        logger: routeLogger,
        description: 'features identified telemetry',
        track: () =>
          telemetry.trackFeaturesIdentified(
            buildTelemetry(
              {
                ...workflowProvenance,
                run_id: resolvedRunId,
                connector_id: connectorId,
                iteration: iteration ?? 1,
                source_id: source.id,
                docs_count: documents.length,
                excluded_features_count: 0,
                total_filters: totalFilters,
                filters_capped: filtersCapped,
                has_filtered_documents: hasFilteredDocuments,
              },
              Date.now() - now,
              canceled
                ? { state: 'canceled' }
                : { state: 'failure', errorCode: toFeatureIdentificationFailureCode(error) }
            ),
            request
          ),
      });

      if (isInferenceProviderError(error)) {
        const connector = await inferenceClient
          .getConnectorById(connectorId)
          .catch(() => undefined);
        if (connector) {
          throw new Error(formatInferenceProviderError(error, connector));
        }
      }

      throw error;
    }
  },
});

const identifyComputedFeaturesRoute = createServerRoute({
  endpoint: 'POST /internal/streams/{sourceId}/features/_identify/computed',
  options: {
    access: 'internal',
    summary: 'Generate and persist computed KI features for a source',
    timeout: { idleSocket: 300_000 },
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage],
    },
  },
  params: lazySchema(() =>
    z.object({
      path: z.object({ sourceId: z.string().max(MAX_ID_LENGTH) }),
      body: z.object({
        start: z.number().optional(),
        end: z.number().optional(),
        runId: z.string().max(MAX_ID_LENGTH).optional(),
        computedFeaturesTimeoutMs: z.number().int().min(1_000).max(240_000),
      }),
    })
  ),
  handler: async ({ params, request, getScopedClients, server, logger, maintenanceService }) => {
    const scopedClients = await getScopedClients({ request });
    const { streamDataEsClient, sourcesClient, licensing } = scopedClients;

    await assertSignificantEventsAccess({ server, licensing });
    await assertNotPaused({ maintenanceService, request });

    const { sourceId } = params.path;
    const routeLogger = logger.get('features_identification', 'computed', sourceId);
    const now = Date.now();
    const {
      start = now - MS_PER_DAY,
      end = now,
      runId = uuidv4(),
      computedFeaturesTimeoutMs,
    } = params.body;

    const { source } = await sourcesClient.get(sourceId);
    const kiClient = await scopedClients.getKnowledgeIndicatorClient(source);
    const signal = getRequestAbortSignal(request);

    try {
      const { features: computedFeatures, errors } = await identifyComputedFeatures({
        target: sourceToAnalysisTarget(source),
        sourceId: source.id,
        start,
        end,
        esClient: streamDataEsClient,
        kiClient,
        logger: routeLogger,
        runId,
        signal,
        timeoutMs: computedFeaturesTimeoutMs,
      });

      return {
        computedFeatures,
        computedFeaturesCount: computedFeatures.length,
        errors,
      };
    } catch (error) {
      // The data behind the source was removed or is not there yet: there is nothing to compute,
      // and a thrown error would be logged as a 500 and retried by the workflow.
      if (isIndexNotFoundError(error)) {
        routeLogger.warn(formatIdentificationFailure('Computed', sourceId, error));
        return { computedFeatures: [], computedFeaturesCount: 0, errors: [] };
      }
      if (isFeatureIdentificationCanceled(error, signal)) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        routeLogger.debug(
          `Computed feature identification canceled for source [${sourceId}]: ${errorMessage}`
        );
      } else {
        logIdentificationFailure(routeLogger, 'Computed', sourceId, error);
      }
      throw error;
    }
  },
});

const identifyMetricsEntitiesRoute = createServerRoute({
  endpoint: 'POST /internal/streams/{sourceId}/features/_identify/metrics_entities',
  options: {
    access: 'internal',
    summary: 'Extract and persist Kubernetes entities from a metrics source',
    timeout: { idleSocket: 300_000 },
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage],
    },
  },
  params: lazySchema(() =>
    z.object({
      path: z.object({ sourceId: z.string().max(MAX_ID_LENGTH) }),
    })
  ),
  handler: async ({ params, request, getScopedClients, server, logger, maintenanceService }) => {
    const scopedClients = await getScopedClients({ request });
    const { streamDataEsClient, sourcesClient, licensing } = scopedClients;

    await assertSignificantEventsAccess({ server, licensing });
    await assertNotPaused({ maintenanceService, request });

    const { sourceId } = params.path;
    const routeLogger = logger.get('features_identification', 'metrics_entities', sourceId);
    const { source } = await sourcesClient.get(sourceId);
    const kiClient = await scopedClients.getKnowledgeIndicatorClient(source);

    return identifyMetricsEntities({
      esClient: streamDataEsClient,
      esql: source.esql,
      sourceId: source.id,
      kiClient,
      logger: routeLogger,
      signal: getRequestAbortSignal(request),
    });
  },
});

const getMetricsDefinitionsRoute = createServerRoute({
  endpoint: 'GET /internal/nightshift/sources/{sourceId}/metrics/definitions',
  options: {
    access: 'internal',
    summary: 'Build measurement definitions for a metrics source',
    timeout: { idleSocket: 300_000 },
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read],
    },
  },
  params: lazySchema(() =>
    z.object({
      path: z.object({ sourceId: z.string().max(MAX_ID_LENGTH) }),
      query: z.object({
        preview: z
          .enum(['true', 'false'])
          .optional()
          .transform((value) => value === 'true'),
      }),
    })
  ),
  handler: async ({ params, request, getScopedClients, server }) => {
    const scopedClients = await getScopedClients({ request });
    const { streamDataEsClient, sourcesClient, licensing } = scopedClients;

    await assertSignificantEventsAccess({ server, licensing });
    await sourcesClient.assertReadable(params.path.sourceId);

    const { source } = await sourcesClient.get(params.path.sourceId);
    const kiClient = await scopedClients.getKnowledgeIndicatorClient();
    const requestSignal = getRequestAbortSignal(request);
    const [{ hits: features }, datasets] = await Promise.all([
      kiClient.getFeatures(source.id),
      getMetricsDatasets({
        esClient: streamDataEsClient,
        sourceQuery: buildMetricsSourceQuery(source.esql),
        signal: requestSignal,
      }),
    ]);
    const typeKIs = features.filter(isMetricsTypeKnowledgeIndicator);
    const templates = getApplicableSignalTemplates(typeKIs, SIGNAL_TEMPLATES);
    const fieldPresence = await checkSignalFields({
      esClient: streamDataEsClient,
      esql: source.esql,
      datasets,
      templates,
      signal: requestSignal,
    });

    const result = buildMeasurementDefinitions({
      esql: source.esql,
      typeKIs,
      templates,
      fieldPresence,
    });
    if (!params.query.preview) {
      return { definitions: result.definitions, skipped: result.skipped };
    }

    return {
      definitions: await runDefinitionPreviews({
        esClient: streamDataEsClient,
        definitions: result.definitions,
        previewPlans: result.previewPlans,
        signal: requestSignal,
      }),
      skipped: result.skipped,
    };
  },
});

const shouldIdentifyRoute = createServerRoute({
  endpoint: 'GET /internal/streams/{sourceId}/features/_should_identify',
  options: {
    access: 'internal',
    summary: 'Check whether KI features identification should run for a source',
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read],
    },
  },
  params: z.object({
    path: z.object({ sourceId: z.string().max(MAX_ID_LENGTH) }),
    query: z.object({
      thresholdHours: z.coerce.number().min(0),
    }),
  }),
  handler: async ({ params, request, getScopedClients, server }) => {
    const scopedClients = await getScopedClients({ request });
    const { licensing } = scopedClients;

    await assertSignificantEventsAccess({ server, licensing });
    // Intentionally not guarded by assertNotPaused: continuous onboarding
    // calls this route to decide whether to skip a source, and a 409 here
    // would turn a clean skip into a workflow failure.

    const { source } = await scopedClients.sourcesClient.get(params.path.sourceId);
    const kiClient = await scopedClients.getKnowledgeIndicatorClient();
    return shouldIdentifyFeatures({
      kiClient,
      sourceId: source.id,
      thresholdHours: params.query.thresholdHours,
    });
  },
});

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export const internalIdentifyKIFeaturesRoutes = {
  ...prepareInferredSamplingRoute,
  ...identifyInferredFeaturesRoute,
  ...identifyComputedFeaturesRoute,
  ...identifyMetricsEntitiesRoute,
  ...getMetricsDefinitionsRoute,
  ...shouldIdentifyRoute,
};
