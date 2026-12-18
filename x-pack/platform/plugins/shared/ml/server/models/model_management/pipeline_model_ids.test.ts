/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import type { MLSavedObjectService } from '../../saved_objects';
import {
  checkPipelineModelsInSpace,
  getInferenceModelIdsFromPipeline,
  MAX_PIPELINE_MODEL_IDS,
} from './pipeline_model_ids';

const inference = (modelId: unknown) => ({ inference: { model_id: modelId } });

const notFoundError = () =>
  new errors.ResponseError(
    elasticsearchClientMock.createApiResponse({ statusCode: 404, body: { error: 'not found' } })
  );

describe('getInferenceModelIdsFromPipeline', () => {
  test('returns no ids for a pipeline without inference processors', () => {
    expect(getInferenceModelIdsFromPipeline({ processors: [{ set: { field: 'a' } }] })).toEqual([]);
    expect(getInferenceModelIdsFromPipeline(undefined)).toEqual([]);
  });

  test('collects ids from top level, foreach and on_failure processors without duplicates', () => {
    const pipeline = {
      processors: [
        inference('model_a'),
        { foreach: { field: 'items', processor: inference('model_b') } },
        {
          set: {
            field: 'a',
            on_failure: [
              inference('model_c'),
              {
                foreach: { field: 'x', processor: { set: { on_failure: [inference('model_d')] } } },
              },
            ],
          },
        },
        { inference: { model_id: 'model_e', on_failure: [inference('model_f')] } },
        inference('model_a'),
      ],
      on_failure: [inference('.elser_model_2')],
    };

    expect(getInferenceModelIdsFromPipeline(pipeline).sort()).toEqual([
      '.elser_model_2',
      'model_a',
      'model_b',
      'model_c',
      'model_d',
      'model_e',
      'model_f',
    ]);
  });

  test('rejects pipeline processors', () => {
    expect(() =>
      getInferenceModelIdsFromPipeline({
        processors: [{ set: { on_failure: [{ pipeline: { name: 'other' } }] } }],
      })
    ).toThrow('Pipeline processors are not supported');
  });

  test.each([
    ['a missing model id', undefined],
    ['a non-string model id', 123],
    ['a wildcard', 'model_*'],
    ['a comma separated list', 'model_a,model_b'],
    ['quotes', 'model" OR "x'],
    ['uppercase characters', 'Model_A'],
    ['an empty string', ''],
  ])('rejects %s', (_description, modelId) => {
    expect(() => getInferenceModelIdsFromPipeline({ processors: [inference(modelId)] })).toThrow(
      'Inference processors must reference a valid model id'
    );
  });

  test('rejects pipelines referencing too many distinct models', () => {
    const processors = Array.from({ length: MAX_PIPELINE_MODEL_IDS + 1 }, (_v, i) =>
      inference(`model_${i}`)
    );
    expect(() => getInferenceModelIdsFromPipeline({ processors })).toThrow(
      `Pipelines cannot reference more than ${MAX_PIPELINE_MODEL_IDS} distinct models`
    );
  });
});

describe('checkPipelineModelsInSpace', () => {
  // model_a: synced to the current space
  // model_b: synced to another space only
  // model_c: has no saved object in any space
  const modelAliases: Record<string, string> = {
    model_a: 'model_a',
    model_b: 'model_b',
    model_c: 'model_c',
    alias_b: 'model_b',
  };
  const deployments: Record<string, string> = {
    deployment_a: 'model_a',
    deployment_b: 'model_b',
    deployment_c: 'model_c',
  };
  const syncedModelIds = ['model_a', 'model_b'];
  const modelIdsInCurrentSpace = ['model_a'];

  let client: ReturnType<typeof elasticsearchServiceMock.createScopedClusterClient>;
  let mlSavedObjectService: MLSavedObjectService;
  let getAllTrainedModelObjectsForAllSpaces: jest.Mock;
  let filterTrainedModelIdsForSpace: jest.Mock;

  beforeEach(() => {
    client = elasticsearchServiceMock.createScopedClusterClient();
    const { ml } = client.asInternalUser;

    ml.getTrainedModels.mockImplementation(async (params) => {
      const modelId = modelAliases[params?.model_id as string];
      if (modelId === undefined) {
        throw notFoundError();
      }
      return {
        count: 1,
        trained_model_configs: [{ model_id: modelId }],
      } as estypes.MlGetTrainedModelsResponse;
    });

    ml.getTrainedModelsStats.mockImplementation(async (params) => {
      const modelId = deployments[params?.model_id as string];
      if (modelId === undefined) {
        throw notFoundError();
      }
      return {
        count: 1,
        trained_model_stats: [{ model_id: modelId }],
      } as estypes.MlGetTrainedModelsStatsResponse;
    });

    getAllTrainedModelObjectsForAllSpaces = jest.fn(async (modelIds: string[]) =>
      modelIds
        .filter((modelId) => syncedModelIds.includes(modelId))
        .map((modelId) => ({ attributes: { model_id: modelId } }))
    );
    filterTrainedModelIdsForSpace = jest.fn(async (modelIds: string[]) =>
      modelIds.filter((modelId) => modelIdsInCurrentSpace.includes(modelId))
    );
    mlSavedObjectService = {
      getAllTrainedModelObjectsForAllSpaces,
      filterTrainedModelIdsForSpace,
    } as unknown as MLSavedObjectService;
  });

  const check = (...modelIds: string[]) =>
    checkPipelineModelsInSpace(
      { processors: modelIds.map((modelId) => inference(modelId)) },
      client,
      mlSavedObjectService
    );

  test('does nothing when the pipeline has no inference processors', async () => {
    await expect(
      checkPipelineModelsInSpace({ processors: [] }, client, mlSavedObjectService)
    ).resolves.toBeUndefined();
    expect(client.asInternalUser.ml.getTrainedModels).not.toHaveBeenCalled();
    expect(getAllTrainedModelObjectsForAllSpaces).not.toHaveBeenCalled();
  });

  test('allows a model synced to the current space', async () => {
    await expect(check('model_a')).resolves.toBeUndefined();
    expect(filterTrainedModelIdsForSpace).toHaveBeenCalledWith(['model_a']);
  });

  test('allows a deployment of a model synced to the current space', async () => {
    await expect(check('deployment_a')).resolves.toBeUndefined();
  });

  test('allows a model with no saved object in any space', async () => {
    await expect(check('model_c', 'deployment_c')).resolves.toBeUndefined();
    expect(filterTrainedModelIdsForSpace).not.toHaveBeenCalled();
  });

  test('allows ids that do not match any model, leaving Elasticsearch to report them', async () => {
    await expect(check('unknown_model')).resolves.toBeUndefined();
    expect(getAllTrainedModelObjectsForAllSpaces).not.toHaveBeenCalled();
  });

  test.each([
    ['model id', 'model_b'],
    ['deployment id', 'deployment_b'],
    ['model alias', 'alias_b'],
  ])('rejects a %s of a model synced to another space', async (_description, id) => {
    await expect(check('model_a', id)).rejects.toMatchObject({
      statusCode: 404,
      message: `No known model with id '${id}'`,
    });
  });

  test('rejects a model in another space referenced from an on_failure handler', async () => {
    await expect(
      checkPipelineModelsInSpace(
        { processors: [inference('model_a')], on_failure: [inference('deployment_b')] },
        client,
        mlSavedObjectService
      )
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  test('passes through unexpected Elasticsearch errors', async () => {
    client.asInternalUser.ml.getTrainedModels.mockRejectedValue(new Error('cluster unavailable'));
    await expect(check('model_a')).rejects.toThrow('cluster unavailable');
  });
});
