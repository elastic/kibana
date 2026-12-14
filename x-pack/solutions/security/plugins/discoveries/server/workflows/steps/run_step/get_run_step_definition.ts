/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup, CoreStart, Logger } from '@kbn/core/server';
import type { IEventLogger } from '@kbn/event-log-plugin/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { v4 as uuidv4 } from 'uuid';
import { executeGenerationWorkflow } from '@kbn/discoveries/impl/attack_discovery/generation/execute_generation_workflow';
import type { WorkflowConfig } from '@kbn/discoveries/impl/attack_discovery/generation/types';
import { getSpaceId } from '@kbn/discoveries/impl/lib/helpers/get_space_id';

import { RunStepCommonDefinition } from '../../../../common/step_types/run_step';
import { getAlertsIndexForSpace } from '../../../lib/get_alerts_index_for_space';
import { isWorkflowsEnabledForSpace } from '../../../lib/is_workflows_enabled_for_space';
import type { DiscoveriesPluginStartDeps } from '../../../types';
import { resolveConnectorDetails } from '../../helpers/resolve_connector_details';
import { resolveDefaultConnectorId } from '../../helpers/resolve_default_connector_id';
import { checkManagedWorkflowIntegrity } from '../../../managed_workflows/check_managed_workflow_integrity';
import { DEFAULT_RUN_STEP_FEATURE_ID } from './constants';

/**
 * Server-side implementation of the Attack Discovery run step.
 *
 * Orchestrates the full pipeline (alert retrieval → generation → validation)
 * in a single workflow step. Supports sync mode (returns discoveries inline)
 * and async mode (fire-and-forget, returns execution_uuid only).
 *
 * The `replacements` map is explicitly excluded from the output for security.
 */
export const getRunStepDefinition = ({
  analytics,
  getEventLogIndex,
  getEventLogger,
  getStartServices,
  logger,
  workflowsManagementApi,
}: {
  analytics?: AnalyticsServiceSetup;
  getEventLogIndex: () => Promise<string>;
  getEventLogger: () => Promise<IEventLogger>;
  getStartServices: () => Promise<{
    coreStart: CoreStart;
    pluginsStart: DiscoveriesPluginStartDeps;
  }>;
  logger: Logger;
  workflowsManagementApi?: WorkflowsServerPluginSetup['management'];
}) =>
  createServerStepDefinition({
    ...RunStepCommonDefinition,
    handler: async (context) => {
      // Known once the pipeline uuid is minted, so the error path can still report which run failed.
      let knownExecutionUuid: string | undefined;
      try {
        // The workflow engine does NOT apply the step schema's zod `.default()`
        // values to `context.input`, so defaulted fields arrive `undefined` when
        // the caller omits them. Mirror the `RunStepInputSchema` defaults here so
        // the documented "all inputs optional" contract holds for every path.
        const {
          additional_context: additionalContext,
          aggregate_by: aggregateBy,
          alert_retrieval_mode: alertRetrievalMode = 'custom_query',
          alert_retrieval_workflow_ids: alertRetrievalWorkflowIds = [],
          alerts,
          connector_id: connectorId,
          end,
          esql_query: esqlQuery,
          feature_id: featureId,
          filter,
          generation_source: generationSource,
          ground_truth_gate_enabled: groundTruthGateEnabled = true,
          // The engine does not apply the schema's zod defaults to
          // `context.input`, so the default is mirrored here (see the note above).
          include_attack_discoveries: includeAttackDiscoveries = true,
          mode = 'sync',
          plugin_id: pluginId,
          size = 100,
          start,
          validation_workflow_id: validationWorkflowId = '',
        } = context.input;

        const executionUuid = uuidv4();
        knownExecutionUuid = executionUuid;

        const { coreStart, pluginsStart } = await getStartServices();
        const request = context.contextManager.getFakeRequest();

        const uiSettingsClient = coreStart.uiSettings.asScopedToClient(
          coreStart.savedObjects.getScopedClient(request)
        );

        if (
          !(await isWorkflowsEnabledForSpace({
            featureFlags: coreStart.featureFlags,
            uiSettingsClient,
          }))
        ) {
          throw new Error('Attack Discovery workflows are not enabled for this space');
        }

        // Resolve the space from the (space-scoped) fake request the same way
        // `executeGenerationWorkflow` does for its authorization guard, so the
        // alerts index is bounded to the schedule's space rather than `-default`.
        const spaceId = getSpaceId({ request });

        const actionsClient = await pluginsStart.actions.getActionsClientWithRequest(request);

        const effectiveConnectorId = connectorId
          ? connectorId
          : await resolveDefaultConnectorId({
              featureId: featureId ?? DEFAULT_RUN_STEP_FEATURE_ID,
              inference: pluginsStart.inference,
              logger,
              request,
              searchInferenceEndpoints: pluginsStart.searchInferenceEndpoints,
              uiSettingsClient,
            });

        context.logger.info(
          `Starting Attack Discovery run step (mode=${mode}, connector=${effectiveConnectorId})`
        );

        const { actionTypeId } = await resolveConnectorDetails({
          actionsClient,
          connectorId: effectiveConnectorId,
          inference: pluginsStart.inference,
          logger,
          request,
        });

        const apiConfig = {
          action_type_id: actionTypeId,
          connector_id: effectiveConnectorId,
        };

        // Pre-supplied alerts are passed directly via `executeParams.alerts`, so
        // the retrieval phase is skipped; otherwise the legacy run-step input
        // enum is bridged to the composite toggles (legacy `custom_only` =>
        // default retrieval off).
        const hasProvidedAlerts = alerts != null && alerts.length > 0;
        const queryMode = alertRetrievalMode === 'esql' ? 'esql' : 'custom_query';

        const workflowConfig: WorkflowConfig = {
          ...(additionalContext != null ? { additional_context: additionalContext } : {}),
          alert_retrieval_mode: queryMode,
          alert_retrieval_workflow_ids: alertRetrievalWorkflowIds,
          alert_retrieval_workflows_enabled: alertRetrievalWorkflowIds.length > 0,
          default_retrieval_enabled: !hasProvidedAlerts && alertRetrievalMode !== 'custom_only',
          ...(esqlQuery != null ? { esql_query: esqlQuery } : {}),
          ...(generationSource != null ? { generation_source: generationSource } : {}),
          ground_truth_gate_enabled: groundTruthGateEnabled,
          // The skill's additional retrieval runs inside the gate, so it is off
          // with the gate. That also keeps the "no alert source" check strict.
          skill_enabled: groundTruthGateEnabled,
          validation_workflow_id: validationWorkflowId,
        };

        const executeParams = {
          ...(alerts != null && alerts.length > 0 ? { alerts } : {}),
          alertsIndexPattern: getAlertsIndexForSpace(spaceId),
          analytics,
          apiConfig,
          authz: pluginsStart.security.authz,
          checkIntegrity:
            workflowsManagementApi != null
              ? async ({
                  logger: checkLogger,
                  spaceId: checkSpaceId,
                }: {
                  logger: Logger;
                  spaceId: string;
                }) => {
                  const { pluginsStart: startDeps } = await getStartServices();
                  return checkManagedWorkflowIntegrity({
                    analytics,
                    logger: checkLogger,
                    spaceId: checkSpaceId,
                    workflowsExtensions: startDeps.workflowsExtensions,
                  });
                }
              : undefined,
          end,
          executionUuid,
          filter,
          getEventLogIndex,
          getEventLogger,
          getStartServices: async () => {
            const services = await getStartServices();
            return {
              coreStart: services.coreStart,
              pluginsStart: services.pluginsStart as unknown,
            };
          },
          logger,
          request,
          // Forward the step's cancellation as the pipeline's stop probe. The
          // engine aborts this signal when the step (or the enclosing parallel
          // branch) times out, but the pipeline is a plain `await` that is not
          // otherwise tied to it — without this it keeps making inference calls
          // after the step has already been marked failed.
          shouldStopExecution: () => context.abortSignal?.aborted === true,
          size,
          start,
          // Only an opting-in caller (a workflow naming `plugin_id`) tags the model calls. The
          // workflow template can hand an unset input over as an empty string.
          ...(pluginId
            ? { telemetryMetadata: { pluginId, ...(aggregateBy ? { aggregateBy } : {}) } }
            : {}),
          trigger: 'workflow',
          type: 'attack_discovery',
          workflowConfig,
          workflowsManagementApi,
        };

        if (mode === 'async') {
          executeGenerationWorkflow(executeParams).catch((err) => {
            logger.error(
              `Async Attack Discovery run failed (execution=${executionUuid}): ${
                err instanceof Error ? err.message : String(err)
              }`
            );
          });

          return {
            output: {
              execution_uuid: executionUuid,
              status: 'pending' as const,
            },
          };
        }

        // sync mode (the default): await the pipeline to completion and return
        // the discoveries inline. The step's own `timeout` bounds the wait for a
        // slow generation. The Agent Builder run tool needs to stay under its
        // 120s wrapper ceiling and applies its own soft deadline separately — it
        // does not use this step, so no soft deadline is applied here.
        const outcome = await executeGenerationWorkflow(executeParams);

        if (outcome.outcome === 'validation_succeeded') {
          const { alertRetrievalResult, generationResult, validationResult } = outcome;

          return {
            output: {
              alerts_context_count: alertRetrievalResult.alertsContextCount,
              // R3: the run step persists via the persist step and returns exactly the
              // discoveries it was handed (`[]` when the persist step did not run).
              // Omitted entirely — not nulled — when the caller opts out, so the
              // output carries none of their weight.
              ...(includeAttackDiscoveries
                ? {
                    attack_discoveries: (validationResult.discoveriesToPersist ?? []) as Array<{
                      alert_ids: string[];
                      details_markdown: string;
                      entity_summary_markdown?: string;
                      id?: string;
                      mitre_attack_tactics?: string[];
                      summary_markdown: string;
                      timestamp?: string;
                      title: string;
                    }>,
                  }
                : {}),
              discovery_count: validationResult.generatedCount,
              execution_uuid: generationResult.executionUuid,
              status: 'completed' as const,
            },
          };
        }

        context.logger.warn(`Attack Discovery validation failed (execution=${executionUuid})`);

        return {
          output: {
            alerts_context_count: 0,
            ...(includeAttackDiscoveries ? { attack_discoveries: null } : {}),
            discovery_count: 0,
            execution_uuid: executionUuid,
            status: 'completed' as const,
          },
        };
      } catch (error) {
        context.logger.error(
          `Attack Discovery run step failed: ${
            error instanceof Error ? error.message : 'Unknown error'
          }`,
          error instanceof Error ? error : undefined
        );

        return {
          // The failed run's uuid lets a consumer join its (refused or errored) generation call.
          ...(knownExecutionUuid
            ? { output: { execution_uuid: knownExecutionUuid, status: 'completed' as const } }
            : {}),
          error: new Error(
            error instanceof Error ? error.message : 'Attack Discovery run step failed'
          ),
        };
      }
    },
  });
