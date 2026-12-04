/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Subject } from 'rxjs';
import { takeUntil } from 'rxjs';
import type { CoreStart } from '@kbn/core/server';
import { FF_CHANGE_DETECTION_ENABLED } from '../../../common';

let changeDetectionEnabled = false;

/**
 * Keeps the change detection flag current for as long as the plugin runs. Call it once from the
 * plugin's `start`. Until the flag first emits, change detection stays off.
 */
export const subscribeToChangeDetectionFlag = ({
  coreStart,
  stop$,
}: {
  coreStart: CoreStart;
  stop$: Subject<void>;
}): void => {
  coreStart.featureFlags
    .getBooleanValue$(FF_CHANGE_DETECTION_ENABLED, false)
    .pipe(takeUntil(stop$))
    .subscribe({
      next: (value) => {
        changeDetectionEnabled = value;
      },
      error: () => {
        changeDetectionEnabled = false;
      },
    });
};

export const isChangeDetectionEnabled = (): boolean => changeDetectionEnabled;
