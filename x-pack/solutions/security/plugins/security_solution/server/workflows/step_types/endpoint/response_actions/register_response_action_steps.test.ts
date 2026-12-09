/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/server/mocks';
import { RESPONSE_ACTION_STEP_IDS } from '../../../../../common/workflows/step_types/endpoint/response_actions/step_ids';
import { createMockEndpointAppContextService } from '../../../../endpoint/mocks';
import { registerResponseActionWorkflowSteps } from './register_response_action_steps';

describe('register_response_action_steps (server)', () => {
  describe('registerResponseActionWorkflowSteps', () => {
    const setup = () => ({
      extensions: workflowsExtensionsMock.createSetup(),
      deps: {
        experimentalFeatures: { responseActionsWorkflowStepsEnabled: true },
        endpointAppContextService: createMockEndpointAppContextService(),
        productFeaturesService: { isEnabled: jest.fn().mockReturnValue(true) },
        getStartServices: jest.fn().mockResolvedValue(undefined),
        logger: loggingSystemMock.createLogger(),
      },
    });

    it('should register nothing when the flag is off', () => {
      const { extensions, deps } = setup();
      deps.experimentalFeatures.responseActionsWorkflowStepsEnabled = false;

      registerResponseActionWorkflowSteps(extensions, deps);

      expect(extensions.registerStepDefinition).not.toHaveBeenCalled();
      expect(deps.getStartServices).not.toHaveBeenCalled();
      expect(deps.productFeaturesService.isEnabled).not.toHaveBeenCalled();
    });

    it.each(['enabled', 'disabled', 'throws'] as const)(
      'should resolve the loader after start when the product feature is %s',
      async (featureState) => {
        const { extensions, deps } = setup();
        if (featureState === 'throws') {
          deps.productFeaturesService.isEnabled.mockImplementation(() => {
            throw new Error('Product features are not configured');
          });
        } else {
          deps.productFeaturesService.isEnabled.mockReturnValue(featureState === 'enabled');
        }

        registerResponseActionWorkflowSteps(extensions, deps);

        expect(extensions.registerStepDefinition).toHaveBeenCalledTimes(1);
        expect(deps.productFeaturesService.isEnabled).not.toHaveBeenCalled();
        const [[loader]] = extensions.registerStepDefinition.mock.calls;
        if (typeof loader !== 'function') throw new Error('Expected an async loader');

        const loading = loader();
        expect(deps.getStartServices).toHaveBeenCalledTimes(1);
        expect(deps.productFeaturesService.isEnabled).not.toHaveBeenCalled();
        const definition = await loading;

        expect(deps.productFeaturesService.isEnabled).toHaveBeenCalledTimes(1);
        expect(deps.productFeaturesService.isEnabled).toHaveBeenCalledWith(
          ProductFeatureSecurityKey.endpointResponseActions
        );
        if (featureState === 'enabled') {
          expect(definition).toMatchObject({ id: 'security.isolateHost' });
        } else {
          expect(definition).toBeUndefined();
          expect(deps.logger.debug).toHaveBeenCalledTimes(1);
        }
      }
    );

    it('should register exactly the shared response action step ids, each once', async () => {
      const { extensions, deps } = setup();

      registerResponseActionWorkflowSteps(extensions, deps);

      const ids = await Promise.all(
        extensions.registerStepDefinition.mock.calls.map(async ([loader]) => {
          if (typeof loader !== 'function') throw new Error('Expected an async loader');
          return (await loader())?.id;
        })
      );
      expect(ids).toEqual(RESPONSE_ACTION_STEP_IDS);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });
});
