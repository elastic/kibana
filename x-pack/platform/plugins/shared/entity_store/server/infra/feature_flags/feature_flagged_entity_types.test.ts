/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import type { FeatureFlagsStart } from '@kbn/core/server';
import { FF_AI_AGENT_ENTITY_ENABLED } from '../../../common';
import {
  FeatureFlaggedEntityTypes,
  onlyGenerallyAvailableTypesEnabled,
} from './feature_flagged_entity_types';

const setup = () => {
  const flag$ = new Subject<boolean>();
  const stop$ = new Subject<void>();
  const getBooleanValue$ = jest.fn().mockReturnValue(flag$.asObservable());
  const featureFlags = { getBooleanValue$ } as unknown as FeatureFlagsStart;
  const types = new FeatureFlaggedEntityTypes();
  return { flag$, stop$, getBooleanValue$, featureFlags, types };
};

describe('FeatureFlaggedEntityTypes', () => {
  it.each(['user', 'host', 'service', 'generic'] as const)(
    'enables %s without watching any flag',
    async (type) => {
      const { types } = setup();

      expect(await types.isEnabled(type)).toBe(true);
    }
  );

  it('keeps ai_agent disabled until the flag has a value', async () => {
    const { types, featureFlags, stop$, getBooleanValue$ } = setup();

    expect(await types.isEnabled('ai_agent')).toBe(false);

    types.watch(featureFlags, stop$);

    expect(getBooleanValue$).toHaveBeenCalledWith(FF_AI_AGENT_ENTITY_ENABLED, false);
    expect(await types.isEnabled('ai_agent')).toBe(false);
  });

  it('follows the ai_agent flag as it changes', async () => {
    const { types, featureFlags, stop$, flag$ } = setup();
    types.watch(featureFlags, stop$);

    flag$.next(true);
    expect(await types.isEnabled('ai_agent')).toBe(true);

    flag$.next(false);
    expect(await types.isEnabled('ai_agent')).toBe(false);
  });

  it('stops following the flag once the plugin stops', async () => {
    const { types, featureFlags, stop$, flag$ } = setup();
    types.watch(featureFlags, stop$);
    flag$.next(true);

    stop$.next();
    flag$.next(false);

    expect(await types.isEnabled('ai_agent')).toBe(true);
  });
});

describe('onlyGenerallyAvailableTypesEnabled', () => {
  it('enables the generally available types and nothing else', async () => {
    expect(await onlyGenerallyAvailableTypesEnabled('host')).toBe(true);
    expect(await onlyGenerallyAvailableTypesEnabled('ai_agent')).toBe(false);
  });
});
