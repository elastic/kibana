/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';

import { ENABLE_SENTINEL_POLICY_VERSION_FLAG } from '../../../common/constants';
import { appContextService } from '../app_context';

import { isSentinelPolicyVersionEnabled } from './sentinel_policy_version';

jest.mock('../app_context');

const mockEnvironment = ({ flag }: { flag?: boolean }) => {
  if (flag === undefined) {
    jest.spyOn(appContextService, 'getFeatureFlags').mockReturnValue(undefined);
  } else {
    jest.spyOn(appContextService, 'getFeatureFlags').mockReturnValue({
      getBooleanValue$: jest.fn().mockReturnValue(of(flag)),
    } as any);
  }
};

describe('isSentinelPolicyVersionEnabled', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    ['flag on', { flag: true }, true],
    ['flag off', { flag: false }, false],
    ['feature flags service unavailable', {}, false],
  ])('%s', async (_name, env, expected) => {
    mockEnvironment(env);
    expect(await isSentinelPolicyVersionEnabled()).toBe(expected);
  });

  it('reads the flag with a false fallback', async () => {
    mockEnvironment({ flag: true });
    await isSentinelPolicyVersionEnabled();
    expect(appContextService.getFeatureFlags()!.getBooleanValue$).toHaveBeenCalledWith(
      ENABLE_SENTINEL_POLICY_VERSION_FLAG,
      false
    );
  });
});
