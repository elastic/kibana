/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import type { ProductFeatureKeyType } from '@kbn/security-solution-features';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/public/mocks';
import { isolateHostStepCommonDefinition } from '../../../../../common/workflows/step_types/endpoint/response_actions/isolate_host/isolate_host_step_common';
import { RESPONSE_ACTION_STEP_IDS } from '../../../../../common/workflows/step_types/endpoint/response_actions/step_ids';
import { registerResponseActionWorkflowSteps } from './register_response_action_steps';

describe('register_response_action_steps (public)', () => {
  describe('registerResponseActionWorkflowSteps', () => {
    const setup = () => ({
      extensions: workflowsExtensionsMock.createSetup(),
      deps: {
        experimentalFeatures: { responseActionsWorkflowStepsEnabled: true },
        productFeatureKeys$: new BehaviorSubject<Set<ProductFeatureKeyType> | null>(null),
        getStartServices: jest.fn().mockResolvedValue(undefined),
      },
    });

    it('should register nothing when the flag is off even with the product feature enabled', () => {
      const { extensions, deps } = setup();
      deps.experimentalFeatures.responseActionsWorkflowStepsEnabled = false;
      deps.productFeatureKeys$.next(new Set([ProductFeatureSecurityKey.endpointResponseActions]));

      registerResponseActionWorkflowSteps(extensions, deps);

      expect(extensions.registerStepDefinition).not.toHaveBeenCalled();
      expect(deps.getStartServices).not.toHaveBeenCalled();
    });

    it.each(['enabled', 'disabled', 'null'] as const)(
      'should resolve the loader with %s product feature keys',
      async (featureState) => {
        const { extensions, deps } = setup();
        if (featureState !== 'null') {
          deps.productFeatureKeys$.next(
            new Set(
              featureState === 'enabled' ? [ProductFeatureSecurityKey.endpointResponseActions] : []
            )
          );
        }

        registerResponseActionWorkflowSteps(extensions, deps);

        expect(extensions.registerStepDefinition).toHaveBeenCalledTimes(1);
        expect(deps.getStartServices).not.toHaveBeenCalled();
        const [[loader]] = extensions.registerStepDefinition.mock.calls;
        if (typeof loader !== 'function') throw new Error('Expected an async loader');

        const definition = await loader();

        expect(deps.getStartServices).toHaveBeenCalledTimes(1);
        if (featureState === 'enabled') {
          expect(definition).toMatchObject(isolateHostStepCommonDefinition);
          expect(definition?.icon).toBeDefined();
        } else {
          expect(definition).toBeUndefined();
        }
      }
    );

    it('should read the current product feature keys only after start services resolve', async () => {
      const { extensions, deps } = setup();
      let resolveStart = () => {};
      deps.getStartServices.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        })
      );
      registerResponseActionWorkflowSteps(extensions, deps);
      const [[loader]] = extensions.registerStepDefinition.mock.calls;
      if (typeof loader !== 'function') throw new Error('Expected an async loader');

      const loading = loader();
      expect(deps.getStartServices).toHaveBeenCalledTimes(1);
      deps.productFeatureKeys$.next(new Set([ProductFeatureSecurityKey.endpointResponseActions]));
      resolveStart();

      await expect(loading).resolves.toMatchObject({ id: 'security.isolateHost' });
    });
    it('should register exactly the shared response action step ids, each once', async () => {
      const { extensions, deps } = setup();
      deps.productFeatureKeys$.next(new Set([ProductFeatureSecurityKey.endpointResponseActions]));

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
