/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import type { FtrProviderContext } from '../../../ftr_provider_context';
import { USER } from '../../../services/ml/security_common';
import { getCommonRequestHeader } from '../../../services/ml/common_api';

export default ({ getService }: FtrProviderContext) => {
  const supertest = getService('supertestWithoutAuth');
  const ml = getService('ml');
  const spacesService = getService('spaces');

  const idSpace1 = 'space1';
  const idSpace2 = 'space2';

  const modelInSpace1 = 'dfa_regression_model_space1';
  const modelInSpace2 = 'dfa_regression_model_space2';
  const modelWithoutSavedObject = 'dfa_regression_model_unsynced';
  const createdPipelineName = `pipeline_${modelInSpace1}`;

  const user = USER.ML_POWERUSER_SPACE1;
  const docs = [{ _source: { common_field: 1 } }];

  const inference = (modelId: string) => ({ inference: { model_id: modelId } });

  async function simulate(pipeline: object, expectedStatusCode: number) {
    const { body, status } = await supertest
      .post(`/s/${idSpace1}/internal/ml/trained_models/pipeline_simulate`)
      .auth(user, ml.securityCommon.getPasswordForUser(user))
      .set(getCommonRequestHeader('1'))
      .send({ pipeline, docs });
    ml.api.assertResponseStatusCode(expectedStatusCode, status, body);
    return body;
  }

  async function createPipeline(pipeline: object, expectedStatusCode: number) {
    const { body, status } = await supertest
      .post(`/s/${idSpace1}/internal/ml/trained_models/create_inference_pipeline`)
      .auth(user, ml.securityCommon.getPasswordForUser(user))
      .set(getCommonRequestHeader('1'))
      .send({ pipelineName: createdPipelineName, pipeline });
    ml.api.assertResponseStatusCode(expectedStatusCode, status, body);
    return body;
  }

  describe('trained model space checks for ingest pipelines', () => {
    before(async () => {
      await spacesService.create({ id: idSpace1, name: 'space_one', disabledFeatures: [] });
      await spacesService.create({ id: idSpace2, name: 'space_two', disabledFeatures: [] });
      await ml.testResources.setKibanaTimeZoneToUTC();

      // created through Kibana, so each gets a saved object in the space it was created in
      await ml.api.createTrainedModel(
        modelInSpace1,
        ml.api.createTestTrainedModelConfig(modelInSpace1, 'regression').body,
        idSpace1
      );
      await ml.api.createTrainedModel(
        modelInSpace2,
        ml.api.createTestTrainedModelConfig(modelInSpace2, 'regression').body,
        idSpace2
      );
      // created directly in Elasticsearch, so it has no saved object in any space
      await ml.api.createTrainedModelES(
        modelWithoutSavedObject,
        ml.api.createTestTrainedModelConfig(modelWithoutSavedObject, 'regression').body
      );

      await ml.api.assertTrainedModelSpaces(modelInSpace1, [idSpace1]);
      await ml.api.assertTrainedModelSpaces(modelInSpace2, [idSpace2]);
      await ml.api.assertTrainedModelSpaces(modelWithoutSavedObject, []);
    });

    after(async () => {
      await ml.api.deleteIngestPipeline(modelInSpace1);
      await ml.api.cleanMlIndices();
      await ml.testResources.cleanMLSavedObjects();
      await spacesService.delete(idSpace1);
      await spacesService.delete(idSpace2);
    });

    describe('POST trained_models/pipeline_simulate', () => {
      it('simulates a pipeline using a model assigned to the current space', async () => {
        const body = await simulate({ processors: [inference(modelInSpace1)] }, 200);
        expect(body.docs).to.have.length(1);
      });

      it('simulates a pipeline using a model with no space assignment', async () => {
        const body = await simulate({ processors: [inference(modelWithoutSavedObject)] }, 200);
        expect(body.docs).to.have.length(1);
      });

      it('returns 404 for a model assigned to another space', async () => {
        const body = await simulate({ processors: [inference(modelInSpace2)] }, 404);
        expect(body.message).to.contain(`No known model with id '${modelInSpace2}'`);
      });

      it('returns 404 for a model assigned to another space in a nested processor', async () => {
        await simulate(
          {
            processors: [
              inference(modelInSpace1),
              { foreach: { field: 'items', processor: inference(modelInSpace2) } },
            ],
          },
          404
        );
        await simulate(
          { processors: [inference(modelInSpace1)], on_failure: [inference(modelInSpace2)] },
          404
        );
      });

      it('returns 400 for a pipeline processor', async () => {
        await simulate({ processors: [{ pipeline: { name: 'any_pipeline' } }] }, 400);
      });
    });

    describe('POST trained_models/create_inference_pipeline', () => {
      it('returns 404 for a model assigned to another space', async () => {
        const body = await createPipeline({ processors: [inference(modelInSpace2)] }, 404);
        expect(body.message).to.contain(`No known model with id '${modelInSpace2}'`);
      });

      it('creates a pipeline using a model assigned to the current space', async () => {
        const body = await createPipeline({ processors: [inference(modelInSpace1)] }, 200);
        expect(body).to.eql({ acknowledged: true });
      });
    });
  });
};
