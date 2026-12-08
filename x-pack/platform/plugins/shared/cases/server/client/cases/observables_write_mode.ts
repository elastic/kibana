/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom, ReplaySubject, type Subscription } from 'rxjs';
import type { FeatureFlagsStart } from '@kbn/core/server';
import {
  OBSERVABLES_TYPE_WRITES_FEATURE_FLAG,
  OBSERVABLES_TYPE_WRITES_FEATURE_FLAG_DEFAULT,
} from '../../../common/constants';
import { getMaxObservablesPerCase } from '../../../common/observables/get_max_observables_per_case';

export interface ObservablesWriteMode {
  /** Where new observables are saved: the case `observables` field or `cases-observables` objects. */
  readonly store: 'case' | 'type';
  /** The limit per case, counted across both stores. */
  readonly maxPerCase: number;
}

/** The write mode for a value of OBSERVABLES_TYPE_WRITES_FEATURE_FLAG. */
export const toObservablesWriteMode = (typeWritesEnabled: boolean): ObservablesWriteMode => ({
  store: typeWritesEnabled ? 'type' : 'case',
  maxPerCase: getMaxObservablesPerCase(typeWritesEnabled),
});

/**
 * Follows OBSERVABLES_TYPE_WRITES_FEATURE_FLAG from plugin start to stop. An add waits for the
 * flag's first evaluation after start, which core holds until the feature flag provider is ready
 * (at most 10 seconds), and from then on reads the latest value at once. After stop it keeps
 * answering with the last value.
 */
export class ObservablesWriteModeTracker {
  private readonly typeWritesEnabled$ = new ReplaySubject<boolean>(1);
  private subscription?: Subscription;

  public start(featureFlags: FeatureFlagsStart): void {
    this.subscription = featureFlags
      .getBooleanValue$(
        OBSERVABLES_TYPE_WRITES_FEATURE_FLAG,
        OBSERVABLES_TYPE_WRITES_FEATURE_FLAG_DEFAULT
      )
      .subscribe((typeWritesEnabled) => this.typeWritesEnabled$.next(typeWritesEnabled));
  }

  public stop(): void {
    this.subscription?.unsubscribe();
    this.subscription = undefined;
    // Answers an add still waiting for a first evaluation with the default.
    this.typeWritesEnabled$.complete();
  }

  /** The current write mode; an add reads it once, so a flag change never splits one add. */
  public getMode = async (): Promise<ObservablesWriteMode> =>
    toObservablesWriteMode(
      await firstValueFrom(this.typeWritesEnabled$, {
        defaultValue: OBSERVABLES_TYPE_WRITES_FEATURE_FLAG_DEFAULT,
      })
    );
}
