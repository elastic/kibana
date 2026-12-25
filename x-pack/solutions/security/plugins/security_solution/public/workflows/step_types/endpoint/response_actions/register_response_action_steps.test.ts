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
import { GetRunningProcessesStepId } from '../../../../../common/workflows/step_types/endpoint/response_actions/get_running_processes/get_running_processes_step_common';
import { GetEndpointFileStepId } from '../../../../../common/workflows/step_types/endpoint/response_actions/get_file/get_file_step_common';
import { KillProcessStepId } from '../../../../../common/workflows/step_types/endpoint/response_actions/kill_process/kill_process_step_common';
import { releaseHostStepCommonDefinition } from '../../../../../common/workflows/step_types/endpoint/response_actions/release_host/release_host_step_common';
import { registerResponseActionWorkflowSteps } from './register_response_action_steps';

const ISOLATE = isolateHostStepCommonDefinition.id;
const KILL = KillProcessStepId;
const GET_PROCESSES = GetRunningProcessesStepId;
const GET_FILE = GetEndpointFileStepId;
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

    const resolveAll = async (extensions: ReturnType<typeof setup>['extensions']) => {
      expect(extensions.registerStepDefinitions).toHaveBeenCalledTimes(1);
      const [loader] = extensions.registerStepDefinitions.mock.calls[0];
      return loader();
    };

    it('should register nothing when the flag is off even with the product feature enabled', () => {
      const { extensions, deps } = setup();
      deps.experimentalFeatures.responseActionsWorkflowStepsEnabled = false;
      deps.productFeatureKeys$.next(new Set([ProductFeatureSecurityKey.endpointResponseActions]));

      registerResponseActionWorkflowSteps(extensions, deps);

      expect(extensions.registerStepDefinitions).not.toHaveBeenCalled();
      expect(deps.getStartServices).not.toHaveBeenCalled();
    });

    it.each([
      [
        'both on',
        { responseActions: true, hostIsolation: true },
        [ISOLATE, RELEASE, KILL, GET_PROCESSES, GET_FILE],
      ],
      [
        'response actions only',
        { responseActions: true, hostIsolation: false },
        [ISOLATE, RELEASE, KILL, GET_PROCESSES, GET_FILE],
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

        expect(extensions.registerStepDefinitions).toHaveBeenCalledTimes(1);
        expect(extensions.registerStepDefinition).not.toHaveBeenCalled();
        expect(deps.getStartServices).not.toHaveBeenCalled();
        const definitions = await resolveAll(extensions);

        expect(definitions.map((definition) => definition.id)).toEqual(expectedIds);
        for (const definition of definitions) {
          expect(definition.icon).toBeDefined();
        }
        expect(deps.getStartServices).toHaveBeenCalledTimes(1);
      }
    );

    it('should check only the response actions key once for all steps', async () => {
      const { extensions, deps } = setup();
      const keys = new Set([ProductFeatureSecurityKey.endpointResponseActions]);
      const has = jest.spyOn(keys, 'has');
      deps.productFeatureKeys$.next(keys);

      registerResponseActionWorkflowSteps(extensions, deps);
      expect((await resolveAll(extensions)).map((definition) => definition.id)).toEqual([
        ISOLATE,
        RELEASE,
        KILL,
        GET_PROCESSES,
        GET_FILE,
      ]);

      expect(has).toHaveBeenCalledTimes(1);
      expect(has).toHaveBeenCalledWith(ProductFeatureSecurityKey.endpointResponseActions);
    });

    it('should not offer any step when the product feature keys were never set', async () => {
      const { extensions, deps } = setup();

      registerResponseActionWorkflowSteps(extensions, deps);

      expect(await resolveAll(extensions)).toEqual([]);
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

      expect(deps.getStartServices).toHaveBeenCalledTimes(1);
      deps.productFeatureKeys$.next(new Set([ProductFeatureSecurityKey.endpointResponseActions]));
      resolveStart();

      expect((await loading).map((definition) => definition.id)).toEqual([
        ISOLATE,
        RELEASE,
        KILL,
        GET_PROCESSES,
        GET_FILE,
      ]);
    });
  });
});
