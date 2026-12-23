/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/server/mocks';
import { registerResponseActionWorkflowSteps } from './register_response_action_steps';

const ISOLATE = 'security.isolateHost';
const KILL = 'security.killProcess';
const SUSPEND = 'security.suspendProcess';
const RELEASE = 'security.releaseHost';

describe('register_response_action_steps (server)', () => {
  describe('registerResponseActionWorkflowSteps', () => {
    const setup = () => ({
      extensions: workflowsExtensionsMock.createSetup(),
      deps: {
        experimentalFeatures: { responseActionsWorkflowStepsEnabled: true },
        productFeaturesService: { isEnabled: jest.fn().mockReturnValue(true) },
        getStartServices: jest.fn().mockResolvedValue(undefined),
        logger: loggingSystemMock.createLogger(),
      },
    });

    const resolveAll = async (extensions: ReturnType<typeof setup>['extensions']) =>
      Promise.all(
        extensions.registerStepDefinition.mock.calls.map(([loader]) => {
          if (typeof loader !== 'function') throw new Error('Expected an async loader');
          return loader();
        })
      );

    it('should register nothing when the flag is off', () => {
      const { extensions, deps } = setup();
      deps.experimentalFeatures.responseActionsWorkflowStepsEnabled = false;

      registerResponseActionWorkflowSteps(extensions, deps);

      expect(extensions.registerStepDefinition).not.toHaveBeenCalled();
      expect(deps.getStartServices).not.toHaveBeenCalled();
      expect(deps.productFeaturesService.isEnabled).not.toHaveBeenCalled();
    });

    it.each([
      [
        'both on',
        { responseActions: true, hostIsolation: true },
        [ISOLATE, RELEASE, KILL, SUSPEND],
      ],
      [
        'response actions only',
        { responseActions: true, hostIsolation: false },
        [ISOLATE, RELEASE, KILL, SUSPEND],
      ],
      ['host isolation only', { responseActions: false, hostIsolation: true }, []],
      ['both off', { responseActions: false, hostIsolation: false }, []],
    ] as const)(
      'should register the expected steps when %s',
      async (_name, { responseActions, hostIsolation }, expectedIds) => {
        const { extensions, deps } = setup();
        deps.productFeaturesService.isEnabled.mockImplementation(
          (feature) =>
            (feature === ProductFeatureSecurityKey.endpointResponseActions && responseActions) ||
            (feature === ProductFeatureSecurityKey.endpointHostIsolation && hostIsolation)
        );

        registerResponseActionWorkflowSteps(extensions, deps);

        expect(extensions.registerStepDefinition).toHaveBeenCalledTimes(4);
        expect(deps.productFeaturesService.isEnabled).not.toHaveBeenCalled();
        const definitions = await resolveAll(extensions);

        expect(definitions.flatMap((definition) => (definition ? [definition.id] : []))).toEqual(
          expectedIds
        );
        expect(deps.getStartServices).toHaveBeenCalledTimes(4);
        for (const call of deps.productFeaturesService.isEnabled.mock.calls) {
          expect(call).toEqual([ProductFeatureSecurityKey.endpointResponseActions]);
        }
        if (expectedIds.length === 0) {
          expect(definitions).toEqual([undefined, undefined, undefined, undefined]);
          expect(deps.logger.debug).toHaveBeenCalledWith(
            `Skipping ${KILL}: product feature is disabled`
          );
          expect(deps.logger.debug).toHaveBeenCalledWith(
            `Skipping ${SUSPEND}: product feature is disabled`
          );
          expect(deps.logger.debug).toHaveBeenCalledWith(
            `Skipping ${ISOLATE}: product feature is disabled`
          );
          expect(deps.logger.debug).toHaveBeenCalledWith(
            `Skipping ${RELEASE}: product feature is disabled`
          );
        }
      }
    );

    it('should skip every step and log when the product feature check throws', async () => {
      const { extensions, deps } = setup();
      deps.productFeaturesService.isEnabled.mockImplementation(() => {
        throw new Error('Product features are not configured');
      });

      registerResponseActionWorkflowSteps(extensions, deps);
      const definitions = await resolveAll(extensions);

      expect(definitions).toEqual([undefined, undefined, undefined, undefined]);
      expect(deps.logger.debug).toHaveBeenCalledWith(
        `Skipping ${KILL}: product feature is unavailable`
      );
      expect(deps.logger.debug).toHaveBeenCalledWith(
        `Skipping ${SUSPEND}: product feature is unavailable`
      );
      expect(deps.logger.debug).toHaveBeenCalledWith(
        `Skipping ${ISOLATE}: product feature is unavailable`
      );
      expect(deps.logger.debug).toHaveBeenCalledWith(
        `Skipping ${RELEASE}: product feature is unavailable`
      );
    });
  });
});
