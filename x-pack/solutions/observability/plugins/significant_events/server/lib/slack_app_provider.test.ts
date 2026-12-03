/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';
import type { FeatureFlagsStart } from '@kbn/core/server';
import { NIGHTSHIFT_ENABLED_FLAG } from '@kbn/nightshift-shared';
import { createElasticAppsProvider } from './slack_app_provider';

const createProvider = ({ flag = true, assistant = false } = {}) => {
  const getBooleanValue$ = jest.fn().mockReturnValue(of(flag));
  const provider = createElasticAppsProvider({
    getFeatureFlags: async () => ({ getBooleanValue$ }) as unknown as FeatureFlagsStart,
    isAssistantEnabled: () => assistant,
  });
  return { provider, getBooleanValue$ };
};

describe('createElasticAppsProvider', () => {
  it.each([true, false])('isEnabled follows the Nightshift flag (%p)', async (flag) => {
    const { provider, getBooleanValue$ } = createProvider({ flag });
    await expect(provider.isEnabled()).resolves.toBe(flag);
    expect(getBooleanValue$).toHaveBeenCalledWith(NIGHTSHIFT_ENABLED_FLAG, false);
  });

  it.each([
    [true, ['nightshift.assistant', 'nightshift.investigation']],
    [false, ['nightshift.investigation']],
  ])('with the assistant enabled %p, lists %p', (assistant, expected) => {
    expect(createProvider({ assistant }).provider.getAgentIds()).toEqual(expected);
  });
});
