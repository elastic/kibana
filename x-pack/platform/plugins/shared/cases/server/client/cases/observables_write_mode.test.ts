/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import { coreMock } from '@kbn/core/server/mocks';
import type { ObservablesWriteMode } from './observables_write_mode';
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

  it('waits for the first evaluation of the flag after start', async () => {
    const { featureFlags, flag$, tracker } = setup();
    tracker.start(featureFlags);
    let mode: ObservablesWriteMode | undefined;
    const pending = tracker.getMode().then((resolved) => {
      mode = resolved;
    });

    await Promise.resolve();
    expect(mode).toBeUndefined();

    flag$.next(true);
    await pending;

    expect(mode).toEqual(TYPE_MODE);
    expect(featureFlags.getBooleanValue$).toHaveBeenCalledWith(
      'cases.observablesTypeWritesEnabled',
      false
    );
  });

  it('follows every change of the flag', async () => {
    const { featureFlags, flag$, tracker } = setup();
    tracker.start(featureFlags);

    flag$.next(true);
    await expect(tracker.getMode()).resolves.toEqual(TYPE_MODE);

    flag$.next(false);
    await expect(tracker.getMode()).resolves.toEqual(CASE_FIELD_MODE);
  });

  it('stops following the flag on stop and keeps answering with its last value', async () => {
    const { featureFlags, flag$, tracker } = setup();
    tracker.start(featureFlags);
    flag$.next(true);

    tracker.stop();

    expect(flag$.observed).toBe(false);
    await expect(tracker.getMode()).resolves.toEqual(TYPE_MODE);
  });

  it('answers an add waiting for a first evaluation with the default on stop', async () => {
    const { featureFlags, tracker } = setup();
    tracker.start(featureFlags);
    const pending = tracker.getMode();

    tracker.stop();

    await expect(pending).resolves.toEqual(CASE_FIELD_MODE);
  });
});
