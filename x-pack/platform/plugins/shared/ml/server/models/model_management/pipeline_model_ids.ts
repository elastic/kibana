/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { IScopedClusterClient } from '@kbn/core/server';
import type { MLSavedObjectService } from '../../saved_objects';
import { MLModelNotFound } from '../../lib/ml_client';

/** The maximum number of distinct model ids a single pipeline may reference. */
export const MAX_PIPELINE_MODEL_IDS = 100;

// Model ids, deployment ids and model aliases use lowercase alphanumerics, '.', '_' and '-'.
// Elastic-provided models start with '.', e.g. '.elser_model_2'.
const MODEL_ID_PATTERN = /^[a-z0-9_.-]+$/;
const MODEL_ID_MAX_LENGTH = 1000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Array.isArray(value) === false;

const collectFromProcessors = (processors: unknown, modelIds: Set<string>): void => {
  if (Array.isArray(processors) === false) {
    return;
  }
  for (const processor of processors as unknown[]) {
    collectFromProcessor(processor, modelIds);
  }
};

const collectFromProcessor = (processor: unknown, modelIds: Set<string>): void => {
  if (isRecord(processor) === false) {
    return;
  }

  for (const [processorType, config] of Object.entries(processor)) {
    if (processorType === 'pipeline') {
      throw Boom.badRequest('Pipeline processors are not supported');
    }

    if (isRecord(config) === false) {
      continue;
    }

    if (processorType === 'inference') {
      const { model_id: modelId } = config;
      if (
        typeof modelId !== 'string' ||
        modelId.length > MODEL_ID_MAX_LENGTH ||
        MODEL_ID_PATTERN.test(modelId) === false
      ) {
        throw Boom.badRequest('Inference processors must reference a valid model id');
      }
      modelIds.add(modelId);
    }

    if (processorType === 'foreach') {
      collectFromProcessor(config.processor, modelIds);
    }

    collectFromProcessors(config.on_failure, modelIds);
  }
};

/**
 * Returns every model id referenced by an inference processor in the pipeline,
 * including those nested in foreach processors and on_failure handlers.
 */
export const getInferenceModelIdsFromPipeline = (pipeline: unknown): string[] => {
  const modelIds = new Set<string>();
  if (isRecord(pipeline)) {
    collectFromProcessors(pipeline.processors, modelIds);
    collectFromProcessors(pipeline.on_failure, modelIds);
  }
  if (modelIds.size > MAX_PIPELINE_MODEL_IDS) {
    throw Boom.badRequest(
      `Pipelines cannot reference more than ${MAX_PIPELINE_MODEL_IDS} distinct models`
    );
  }
  return [...modelIds];
};

const isNotFoundError = (error: unknown): boolean => isRecord(error) && error.statusCode === 404;

/**
 * Resolves a model id, model alias or deployment id to the ids of the models it refers to.
 * Returns an empty list when nothing matches.
 */
const resolveModelIds = async (client: IScopedClusterClient, id: string): Promise<string[]> => {
  try {
    const { trained_model_configs: configs } = await client.asInternalUser.ml.getTrainedModels({
      model_id: id,
    });
    return configs.map(({ model_id: modelId }) => modelId);
  } catch (error) {
    if (isNotFoundError(error) === false) {
      throw error;
    }
  }

  try {
    const { trained_model_stats: stats } = await client.asInternalUser.ml.getTrainedModelsStats({
      model_id: id,
    });
    return stats.map(({ model_id: modelId }) => modelId);
  } catch (error) {
    if (isNotFoundError(error) === false) {
      throw error;
    }
  }

  return [];
};

/**
 * Ensures that every trained model referenced by the pipeline's inference processors is
 * visible in the current space. Models without a trained model saved object in any space
 * are allowed; models assigned to spaces must be assigned to the current space.
 */
export const checkPipelineModelsInSpace = async (
  pipeline: unknown,
  client: IScopedClusterClient,
  mlSavedObjectService: MLSavedObjectService
): Promise<void> => {
  const referencedIds = getInferenceModelIdsFromPipeline(pipeline);
  if (referencedIds.length === 0) {
    return;
  }

  // map each resolved model id to the ids the pipeline used to reference it
  const referencesByModelId = new Map<string, string[]>();
  const resolved = await Promise.all(
    referencedIds.map(async (id) => ({ id, modelIds: await resolveModelIds(client, id) }))
  );
  for (const { id, modelIds } of resolved) {
    for (const modelId of modelIds) {
      referencesByModelId.set(modelId, [...(referencesByModelId.get(modelId) ?? []), id]);
    }
  }

  const resolvedModelIds = [...referencesByModelId.keys()];
  if (resolvedModelIds.length === 0) {
    return;
  }

  const savedObjects =
    await mlSavedObjectService.getAllTrainedModelObjectsForAllSpaces(resolvedModelIds);
  const syncedModelIds = [
    ...new Set(savedObjects.map(({ attributes }) => attributes.model_id)),
  ].filter((modelId) => referencesByModelId.has(modelId));
  if (syncedModelIds.length === 0) {
    return;
  }

  const modelIdsInSpace = new Set(
    await mlSavedObjectService.filterTrainedModelIdsForSpace(syncedModelIds)
  );
  const missingIds = syncedModelIds
    .filter((modelId) => modelIdsInSpace.has(modelId) === false)
    .flatMap((modelId) => referencesByModelId.get(modelId) ?? []);

  if (missingIds.length) {
    throw new MLModelNotFound(`No known model with id '${[...new Set(missingIds)].join(',')}'`);
  }
};
