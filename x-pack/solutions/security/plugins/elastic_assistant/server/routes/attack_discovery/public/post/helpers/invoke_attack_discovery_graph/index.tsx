/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionsClient } from '@kbn/actions-plugin/server';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { ApiConfig, AttackDiscovery, Replacements } from '@kbn/elastic-assistant-common';
import type { AnonymizationFieldResponse } from '@kbn/elastic-assistant-common/impl/schemas';
import type { AliasedAlerts } from '@kbn/discoveries';
import {
  aliasAlertIds,
  attackDiscoveryTemplateOmissionMessage,
  capAttackDiscoveryTemplateCount,
  resolveAttackDiscoveryTemplateCompletion,
  restoreAlertIds,
  restoreAlertIdsInDocuments,
} from '@kbn/discoveries';
import type { InferenceClient, InferenceConnectorType } from '@kbn/inference-common';
import { ActionsClientLlm, InferenceClientLlm } from '@kbn/langchain/server';
import type { BaseLLM } from '@langchain/core/language_models/llms';
import type { PublicMethodsOf } from '@kbn/utility-types';
import { getLangSmithTracer } from '@kbn/langchain/server/tracers/langsmith';
import type { Document } from '@langchain/core/documents';

import type { AttackDiscoveryGraphState } from '../../../../../../lib/langchain/graphs';
import { getDefaultAttackDiscoveryGraph } from '../../../../../../lib/attack_discovery/graphs/default_attack_discovery_graph';
import {
  ATTACK_DISCOVERY_GRAPH_RUN_NAME,
  ATTACK_DISCOVERY_TAG,
} from '../../../../../../lib/attack_discovery/graphs/default_attack_discovery_graph/constants';
import { throwIfErrorCountsExceeded } from '../throw_if_error_counts_exceeded';
import { throwIfInvalidAnonymization } from '../throw_if_invalid_anonymization';
import { getLlmType } from '../../../../../utils';
import { getAttackDiscoveryPrompts } from '../../../../../../lib/attack_discovery/graphs/default_attack_discovery_graph/prompts';

export const invokeAttackDiscoveryGraph = async ({
  actionsClient,
  alertsIndexPattern,
  anonymizationFields,
  apiConfig,
  connectorTimeout,
  end,
  esClient,
  filter,
  inferenceClient,
  langSmithProject,
  langSmithApiKey,
  latestReplacements,
  logger,
  onNewReplacements,
  savedObjectsClient,
  size,
  start,
}: {
  actionsClient: PublicMethodsOf<ActionsClient>;
  alertsIndexPattern: string;
  anonymizationFields: AnonymizationFieldResponse[];
  apiConfig: ApiConfig;
  connectorTimeout: number;
  end?: string;
  esClient: ElasticsearchClient;
  filter?: Record<string, unknown>;
  inferenceClient?: InferenceClient;
  langSmithProject?: string;
  langSmithApiKey?: string;
  latestReplacements: Replacements;
  logger: Logger;
  onNewReplacements: (newReplacements: Replacements) => void;
  savedObjectsClient: SavedObjectsClientContract;
  start?: string;
  size: number;
}): Promise<{
  anonymizedAlerts: Document[];
  attackDiscoveries: AttackDiscovery[] | null;
}> => {
  throwIfInvalidAnonymization(anonymizationFields);

  const llmType = getLlmType(apiConfig.actionTypeId);
  const isInferenceEndpoint =
    apiConfig.actionTypeId === ('.inference' as InferenceConnectorType.Inference);

  // Guard: inference endpoint connectors must always have an inferenceClient.
  // Fail loudly here rather than silently routing to the legacy Actions path.
  if (isInferenceEndpoint && inferenceClient == null) {
    throw new Error(
      `inferenceClient is required for connector "${apiConfig.connectorId}" ` +
        `(actionTypeId: ${apiConfig.actionTypeId}) but was not provided`
    );
  }

  const model = apiConfig.model;
  const tags = [ATTACK_DISCOVERY_TAG, llmType, model].flatMap((tag) => tag ?? []);

  const traceOptions = {
    projectName: langSmithProject,
    tracers: [
      ...getLangSmithTracer({
        apiKey: langSmithApiKey,
        projectName: langSmithProject,
        logger,
      }),
    ],
  };

  const llm: BaseLLM =
    isInferenceEndpoint && inferenceClient != null
      ? new InferenceClientLlm({
          connectorId: apiConfig.connectorId,
          inferenceClient,
          llmType,
          logger,
          model,
          temperature: 0,
          timeout: connectorTimeout,
          telemetryMetadata: {
            pluginId: 'security_attack_discovery',
          },
        })
      : new ActionsClientLlm({
          actionsClient,
          connectorId: apiConfig.connectorId,
          llmType,
          logger,
          model,
          temperature: 0, // zero temperature for attack discovery, because we want structured JSON output
          timeout: connectorTimeout,
          traceOptions,
          telemetryMetadata: {
            pluginId: 'security_attack_discovery',
          },
        });

  const attackDiscoveryPrompts = await getAttackDiscoveryPrompts({
    connectorId: apiConfig.connectorId,
    // if in future oss has different prompt, add it as model here
    model,
    provider: llmType,
    savedObjectsClient,
  });

  const completeWithTemplate = await resolveAttackDiscoveryTemplateCompletion({
    inferenceClient: isInferenceEndpoint ? inferenceClient : undefined,
    connectorId: apiConfig.connectorId,
    logger,
    timeout: connectorTimeout,
  });

  // This route has no pre-supplied alerts. The graph retrieves `size` alerts and
  // later reports that same count, so cap it before retrieval.
  let sizeForGraph = size;
  if (completeWithTemplate) {
    const requestedSize = sizeForGraph;
    sizeForGraph = capAttackDiscoveryTemplateCount(sizeForGraph) ?? sizeForGraph;
    if (sizeForGraph < requestedSize) {
      logger.warn(
        attackDiscoveryTemplateOmissionMessage(requestedSize - sizeForGraph, requestedSize)
      );
    }
  }

  // Present the retrieved alerts to the model under short aliases and map them back after the
  // graph, so a copy slip in a long alert id cannot make the hallucination filter drop a correct
  // discovery.
  const aliasState: { aliased?: AliasedAlerts } = {};

  const graph = getDefaultAttackDiscoveryGraph({
    alertsIndexPattern,
    anonymizationFields,
    end,
    esClient,
    filter,
    llm,
    logger,
    onNewReplacements,
    prompts: attackDiscoveryPrompts,
    replacements: latestReplacements,
    size: sizeForGraph,
    start,
    transformRetrievedDocuments: (documents) => {
      const aliasedAlerts = aliasAlertIds(documents);
      aliasState.aliased = aliasedAlerts;
      return aliasedAlerts.alerts;
    },
    ...(completeWithTemplate ? { completeWithTemplate } : {}),
  });

  logger?.debug(() => 'invokeAttackDiscoveryGraph: invoking the Attack discovery graph');

  const result: AttackDiscoveryGraphState = await graph.invoke(
    {},
    {
      callbacks: [...(traceOptions?.tracers ?? [])],
      runName: ATTACK_DISCOVERY_GRAPH_RUN_NAME,
      tags,
    }
  );

  const {
    insights: attackDiscoveries,
    anonymizedDocuments: anonymizedAlerts,
    errors,
    generationAttempts,
    hallucinationFailures,
    maxGenerationAttempts,
    maxHallucinationFailures,
  } = result;

  // a run that has discoveries keeps them, even when the last allowed attempt is the one that produced them:
  if (!attackDiscoveries?.length) {
    throwIfErrorCountsExceeded({
      errors,
      generationAttempts,
      hallucinationFailures,
      logger,
      maxGenerationAttempts,
      maxHallucinationFailures,
    });
  }

  const { aliased } = aliasState;
  if (aliased == null) {
    return { anonymizedAlerts, attackDiscoveries };
  }

  const { aliasToId, prefix } = aliased;
  const { discoveries, stats } = restoreAlertIds({
    aliasToId,
    discoveries: attackDiscoveries,
    prefix,
  });

  if (stats.unknown > 0 || stats.normalized > 0) {
    logger.debug(
      () =>
        `Alert id aliases: ${stats.normalized} normalized, ${stats.unknown} unknown of ${aliasToId.size} aliases`
    );
  }

  return {
    anonymizedAlerts: restoreAlertIdsInDocuments(anonymizedAlerts, aliasToId),
    attackDiscoveries: discoveries,
  };
};
