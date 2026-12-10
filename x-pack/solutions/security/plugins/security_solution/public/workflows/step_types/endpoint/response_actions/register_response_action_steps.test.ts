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
import { releaseHostStepCommonDefinition } from '../../../../../common/workflows/step_types/endpoint/response_actions/release_host/release_host_step_common';
import { registerResponseActionWorkflowSteps } from './register_response_action_steps';

const ISOLATE = isolateHostStepCommonDefinition.id;
const RELEASE = releaseHostStepCommonDefinition.id;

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

    const resolveAll = async (extensions: ReturnType<typeof setup>['extensions']) =>
      Promise.all(
        extensions.registerStepDefinition.mock.calls.map(([loader]) => {
          if (typeof loader !== 'function') throw new Error('Expected an async loader');
          return loader();
        })
      );

    it('should register nothing when the flag is off even with the product feature enabled', () => {
      const { extensions, deps } = setup();
      deps.experimentalFeatures.responseActionsWorkflowStepsEnabled = false;
      deps.productFeatureKeys$.next(new Set([ProductFeatureSecurityKey.endpointResponseActions]));

      registerResponseActionWorkflowSteps(extensions, deps);

      expect(extensions.registerStepDefinition).not.toHaveBeenCalled();
      expect(deps.getStartServices).not.toHaveBeenCalled();
    });

    it.each([
      ['both on', { responseActions: true, hostIsolation: true }, [ISOLATE, RELEASE]],
      [
        'response actions only',
        { responseActions: true, hostIsolation: false },
        [ISOLATE, RELEASE],
      ],
      ['host isolation only', { responseActions: false, hostIsolation: true }, []],
      ['both off', { responseActions: false, hostIsolation: false }, []],
    ] as const)(
      'should register the expected steps when %s',
      async (_name, { responseActions, hostIsolation }, expectedIds) => {
        const { extensions, deps } = setup();
        const keys = new Set<ProductFeatureKeyType>();
        if (responseActions) keys.add(ProductFeatureSecurityKey.endpointResponseActions);
        if (hostIsolation) keys.add(ProductFeatureSecurityKey.endpointHostIsolation);
        deps.productFeatureKeys$.next(keys);

        registerResponseActionWorkflowSteps(extensions, deps);

        expect(extensions.registerStepDefinition).toHaveBeenCalledTimes(2);
        expect(deps.getStartServices).not.toHaveBeenCalled();
        const definitions = await resolveAll(extensions);

        expect(definitions.flatMap((definition) => (definition ? [definition.id] : []))).toEqual(
          expectedIds
        );
        for (const definition of definitions) {
          if (definition) expect(definition.icon).toBeDefined();
        }
        expect(deps.getStartServices).toHaveBeenCalledTimes(2);
      }
    );

    it('should check only the response actions key for each step', async () => {
      const { extensions, deps } = setup();
      const keys = new Set([ProductFeatureSecurityKey.endpointResponseActions]);
      const has = jest.spyOn(keys, 'has');
      deps.productFeatureKeys$.next(keys);

      registerResponseActionWorkflowSteps(extensions, deps);
      await resolveAll(extensions);

      expect(has).toHaveBeenCalledTimes(2);
      expect(has).toHaveBeenNthCalledWith(1, ProductFeatureSecurityKey.endpointResponseActions);
      expect(has).toHaveBeenNthCalledWith(2, ProductFeatureSecurityKey.endpointResponseActions);
    });

    it('should not offer any step when the product feature keys were never set', async () => {
      const { extensions, deps } = setup();

      registerResponseActionWorkflowSteps(extensions, deps);

      expect(await resolveAll(extensions)).toEqual([undefined, undefined]);
    });

    it('should read the current product feature keys only after start services resolve', async () => {
      const { extensions, deps } = setup();
      let resolveStart = () => {};
      deps.getStartServices.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        })
      );
      registerResponseActionWorkflowSteps(extensions, deps);
      const loading = resolveAll(extensions);

      expect(deps.getStartServices).toHaveBeenCalledTimes(2);
      deps.productFeatureKeys$.next(new Set([ProductFeatureSecurityKey.endpointResponseActions]));
      resolveStart();

      expect((await loading).map((definition) => definition?.id)).toEqual([ISOLATE, RELEASE]);
    });
  });
});
