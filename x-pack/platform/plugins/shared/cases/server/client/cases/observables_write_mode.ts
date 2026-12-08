/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Subscription } from 'rxjs';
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
 * Follows OBSERVABLES_TYPE_WRITES_FEATURE_FLAG from plugin start to stop, so every add reads the
 * flag's current value without waiting for an evaluation. Until the first evaluation, and after
 * stop, it holds the flag's default.
 */
export class ObservablesWriteModeTracker {
  private typeWritesEnabled = OBSERVABLES_TYPE_WRITES_FEATURE_FLAG_DEFAULT;
  private subscription?: Subscription;

  public start(featureFlags: FeatureFlagsStart): void {
    this.subscription = featureFlags
      .getBooleanValue$(
        OBSERVABLES_TYPE_WRITES_FEATURE_FLAG,
        OBSERVABLES_TYPE_WRITES_FEATURE_FLAG_DEFAULT
      )
      .subscribe((typeWritesEnabled) => {
        this.typeWritesEnabled = typeWritesEnabled;
      });
  }

  public stop(): void {
    this.subscription?.unsubscribe();
    this.subscription = undefined;
  }

  /** The current write mode; an add reads it once, so a flag change never splits one add. */
  public getMode = (): ObservablesWriteMode => toObservablesWriteMode(this.typeWritesEnabled);
}
