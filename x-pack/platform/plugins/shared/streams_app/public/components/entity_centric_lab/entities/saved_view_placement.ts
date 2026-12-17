/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Publishes where saved views are listed so Observability can rebuild the
 * left nav without importing this Streams bundle.
 *
 * The flag lives in `elasticOn_v_savedViewPlacement` (written by
 * VariationProvider). Header is the default, so a missing key counts.
 * Left nav is stored explicitly. Header mode hides the left-nav list.
 */

import { BehaviorSubject } from 'rxjs';

/** Must match the key in observability `entity_centric_lab_integrations.ts`. */
export const SAVED_VIEW_PLACEMENT_GLOBAL_KEY = '__kbnEntityCentricLabSavedViewPlacement$__';

const STORAGE_KEY = 'elasticOn_v_savedViewPlacement';

export const readSavedViewsInHeader = (): boolean => {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== 'leftNav';
  } catch {
    return true;
  }
};

interface SharedState {
  readonly subject: BehaviorSubject<boolean>;
}

const getSharedState = (): SharedState => {
  const root = globalThis as unknown as Record<string, SharedState | undefined>;
  let state = root[SAVED_VIEW_PLACEMENT_GLOBAL_KEY];
  if (!state) {
    state = { subject: new BehaviorSubject<boolean>(readSavedViewsInHeader()) };
    root[SAVED_VIEW_PLACEMENT_GLOBAL_KEY] = state;
  }
  return state;
};

/** Re-read localStorage and push the current placement to the nav. */
export const publishSavedViewPlacement = (): void => {
  getSharedState().subject.next(readSavedViewsInHeader());
};
