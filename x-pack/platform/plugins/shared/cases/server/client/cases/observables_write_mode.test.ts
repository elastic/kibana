/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import { coreMock } from '@kbn/core/server/mocks';
import { ObservablesWriteModeTracker, toObservablesWriteMode } from './observables_write_mode';

const CASE_FIELD_MODE = { store: 'case', maxPerCase: 50 };
const TYPE_MODE = { store: 'type', maxPerCase: 10_000 };

describe('toObservablesWriteMode', () => {
  it('saves to cases-observables with a limit of 10,000 when the flag is on', () => {
    expect(toObservablesWriteMode(true)).toEqual(TYPE_MODE);
  });

  it('saves to the case field with a limit of 50 when the flag is off', () => {
    expect(toObservablesWriteMode(false)).toEqual(CASE_FIELD_MODE);
  });
});

describe('ObservablesWriteModeTracker', () => {
  const setup = () => {
    const { featureFlags } = coreMock.createStart();
    const flag$ = new Subject<boolean>();
    featureFlags.getBooleanValue$.mockReturnValue(flag$);
    const tracker = new ObservablesWriteModeTracker();
    return { featureFlags, flag$, tracker };
  };

  it('saves to the case field before start and until the flag is first evaluated', () => {
    const { featureFlags, tracker } = setup();
    expect(tracker.getMode()).toEqual(CASE_FIELD_MODE);

    tracker.start(featureFlags);

    expect(featureFlags.getBooleanValue$).toHaveBeenCalledWith(
      'cases.observablesTypeWritesEnabled',
      false
    );
    expect(tracker.getMode()).toEqual(CASE_FIELD_MODE);
  });

  it('follows every change of the flag', () => {
    const { featureFlags, flag$, tracker } = setup();
    tracker.start(featureFlags);

    flag$.next(true);
    expect(tracker.getMode()).toEqual(TYPE_MODE);

    flag$.next(false);
    expect(tracker.getMode()).toEqual(CASE_FIELD_MODE);
  });

  it('stops following the flag on stop', () => {
    const { featureFlags, flag$, tracker } = setup();
    tracker.start(featureFlags);

    tracker.stop();

    expect(flag$.observed).toBe(false);
  });
});
