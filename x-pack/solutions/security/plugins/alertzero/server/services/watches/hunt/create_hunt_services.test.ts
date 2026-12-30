/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import type { MitreAttackDataClient } from '@kbn/mitre-attack-plugin/server';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import { BehaviorSubject } from 'rxjs';
import { createWorkerFeatureFlagValues } from '../../../workers/feature_flags';
import { createHuntServices } from './create_hunt_services';
import { MATCH_VALIDATION_FEATURE_FLAG } from './validation/validate_unlinked_matches';

describe('createHuntServices', () => {
  it('resolves every service when it is read, so it can be built before start', () => {
    const mitre: { client?: MitreAttackDataClient } = {};
    const proposalsService = {};
    const privileges = {};
    const getProposalsPlugin = jest.fn(
      () =>
        ({
          getProposalsService: () => proposalsService,
          getProposalPrivileges: () => privileges,
        }) as unknown as ProposalsPluginStart
    );

    const services = createHuntServices({
      getProposalsPlugin,
      getInference: () => undefined,
      getSearchInferenceEndpoints: () => undefined,
      getMitreDataClient: () => mitre.client,
      getFeatureFlag: jest.fn(),
    });

    expect(getProposalsPlugin).not.toHaveBeenCalled();
    expect(services.mitreDataClient).toBeUndefined();

    mitre.client = {} as MitreAttackDataClient;

    expect(services.mitreDataClient).toBe(mitre.client);
    expect(services.getProposalsService()).toBe(proposalsService);
    expect(services.getProposalPrivileges()).toBe(privileges);
  });

  it('reads the match validation flag through the Worker flag list each time it is asked', () => {
    const flag$ = new BehaviorSubject(true);
    const { featureFlags } = coreMock.createStart();
    featureFlags.getBooleanValue$.mockReturnValue(flag$);
    const values = createWorkerFeatureFlagValues([MATCH_VALIDATION_FEATURE_FLAG]);
    const subscription = values.followCoreFeatureFlags(featureFlags);
    const getFeatureFlag = jest.spyOn(values, 'get');

    const services = createHuntServices({
      getProposalsPlugin: jest.fn(),
      getInference: () => undefined,
      getSearchInferenceEndpoints: () => undefined,
      getMitreDataClient: () => undefined,
      getFeatureFlag: values.get,
    });
    const seen = [services.isMatchValidationEnabled()];
    flag$.next(false);
    seen.push(services.isMatchValidationEnabled());
    subscription.unsubscribe();

    expect(seen).toEqual([true, false]);
    expect(getFeatureFlag).toHaveBeenCalledWith(MATCH_VALIDATION_FEATURE_FLAG);
  });
});
