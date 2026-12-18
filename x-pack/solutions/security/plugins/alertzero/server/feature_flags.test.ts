/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { BehaviorSubject } from 'rxjs';
import { createAlertZeroFeatureFlagValues } from './feature_flags';
import type { AlertZeroFeatureFlag } from './feature_flags';

const BOOLEAN_FLAG: AlertZeroFeatureFlag<boolean> = { key: 'alertzero.example', fallback: true };
const STRING_FLAG: AlertZeroFeatureFlag<string> = {
  key: 'alertzero.exampleMode',
  fallback: 'shadow',
};

const createFeatureFlags = () => {
  const { featureFlags } = coreMock.createStart();
  const boolean$ = new BehaviorSubject(false);
  const string$ = new BehaviorSubject('on');
  jest.mocked(featureFlags.getBooleanValue$).mockReturnValue(boolean$);
  jest.mocked(featureFlags.getStringValue$).mockReturnValue(string$);
  return { featureFlags, boolean$, string$ };
};

describe('createAlertZeroFeatureFlagValues', () => {
  it('reads each fallback until start subscribes', () => {
    const values = createAlertZeroFeatureFlagValues([BOOLEAN_FLAG, STRING_FLAG]);

    expect(values.get(BOOLEAN_FLAG)).toBe(true);
    expect(values.get(STRING_FLAG)).toBe('shadow');
  });

  it('subscribes to each flag with its own fallback and holds the latest value', () => {
    const values = createAlertZeroFeatureFlagValues([BOOLEAN_FLAG, STRING_FLAG]);
    const { featureFlags, boolean$ } = createFeatureFlags();

    values.followCoreFeatureFlags(featureFlags);

    expect(featureFlags.getBooleanValue$).toHaveBeenCalledWith('alertzero.example', true);
    expect(featureFlags.getStringValue$).toHaveBeenCalledWith('alertzero.exampleMode', 'shadow');
    expect(values.get(BOOLEAN_FLAG)).toBe(false);
    expect(values.get(STRING_FLAG)).toBe('on');

    boolean$.next(true);

    expect(values.get(BOOLEAN_FLAG)).toBe(true);
  });

  it('stops following the flags once the subscription ends', () => {
    const values = createAlertZeroFeatureFlagValues([BOOLEAN_FLAG]);
    const { featureFlags, boolean$ } = createFeatureFlags();

    values.followCoreFeatureFlags(featureFlags).unsubscribe();
    boolean$.next(true);

    expect(boolean$.observed).toBe(false);
    expect(values.get(BOOLEAN_FLAG)).toBe(false);
  });

  it('throws for a flag no Worker declares', () => {
    const values = createAlertZeroFeatureFlagValues([BOOLEAN_FLAG]);

    expect(() => values.get(STRING_FLAG)).toThrow(
      'Feature flag alertzero.exampleMode is not declared by AlertZero'
    );
  });

  it('rejects two declarations of one flag with different fallbacks', () => {
    expect(() =>
      createAlertZeroFeatureFlagValues([BOOLEAN_FLAG, { key: BOOLEAN_FLAG.key, fallback: 'on' }])
    ).toThrow('AlertZero declares feature flag alertzero.example with different fallbacks');
  });

  it('follows a flag two Workers declare the same way once', () => {
    const { featureFlags } = createFeatureFlags();
    const values = createAlertZeroFeatureFlagValues([BOOLEAN_FLAG, { ...BOOLEAN_FLAG }]);

    values.followCoreFeatureFlags(featureFlags);

    expect(featureFlags.getBooleanValue$).toHaveBeenCalledTimes(1);
  });

  it('throws when a flag is read with a fallback of another type than its declaration', () => {
    const values = createAlertZeroFeatureFlagValues([BOOLEAN_FLAG]);

    expect(() => values.get({ key: BOOLEAN_FLAG.key, fallback: 'off' })).toThrow(
      'Feature flag alertzero.example is declared as a boolean flag'
    );
  });
});
