/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/server/mocks';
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

    describe.each([
      [0, 'security.isolateHost', ProductFeatureSecurityKey.endpointResponseActions],
      [1, 'security.releaseHost', ProductFeatureSecurityKey.endpointHostIsolation],
    ] as const)('loader %s (%s)', (index, id, productFeature) => {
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

          expect(extensions.registerStepDefinition).toHaveBeenCalledTimes(2);
          expect(deps.productFeaturesService.isEnabled).not.toHaveBeenCalled();
          const [loader] = extensions.registerStepDefinition.mock.calls[index];
          if (typeof loader !== 'function') throw new Error('Expected an async loader');

          const loading = loader();
          expect(deps.getStartServices).toHaveBeenCalledTimes(1);
          expect(deps.productFeaturesService.isEnabled).not.toHaveBeenCalled();
          const definition = await loading;

          expect(deps.productFeaturesService.isEnabled).toHaveBeenCalledTimes(1);
          expect(deps.productFeaturesService.isEnabled).toHaveBeenCalledWith(productFeature);
          if (featureState === 'enabled') {
            expect(definition).toMatchObject({ id });
          } else {
            expect(definition).toBeUndefined();
            expect(deps.logger.debug).toHaveBeenCalledTimes(1);
            expect(deps.logger.debug).toHaveBeenCalledWith(
              `Skipping ${id}: product feature is ${featureState === 'throws' ? 'unavailable' : 'disabled'}`
            );
          }
        }
      );
    });

    it('should offer only release when only host isolation is enabled', async () => {
      const { extensions, deps } = setup();
      deps.productFeaturesService.isEnabled.mockImplementation(
        (feature) => feature === ProductFeatureSecurityKey.endpointHostIsolation
      );
      registerResponseActionWorkflowSteps(extensions, deps);
      expect(extensions.registerStepDefinition).toHaveBeenCalledTimes(2);
      const definitions = await Promise.all(
        extensions.registerStepDefinition.mock.calls.map(([loader]) => {
          if (typeof loader !== 'function') throw new Error('Expected an async loader');
          return loader();
        })
      );
      expect(definitions[0]).toBeUndefined();
      expect(definitions[1]).toMatchObject({ id: 'security.releaseHost' });
      expect(deps.endpointAppContextService.getEndpointAuthz).not.toHaveBeenCalled();
    });
  });
});
