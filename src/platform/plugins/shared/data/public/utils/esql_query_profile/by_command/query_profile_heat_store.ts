/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useMemo } from 'react';
import { BehaviorSubject, map } from 'rxjs';
import useObservable from 'react-use/lib/useObservable';
import type { QueryProfileHeat } from './query_profile_heat';

/**
 * The heat of the query most recently shown on each editor, kept for the page session so the profile
 * view and an editor, which are in different parts of the page, can share it. An editor is named by
 * the host, such as a Discover tab, so that one editor never shows or clears the shares of another.
 */
const heats$ = new BehaviorSubject<ReadonlyMap<string, QueryProfileHeat>>(new Map());

export const setQueryProfileHeat = (editorId: string, next: QueryProfileHeat | undefined): void => {
  const heats = new Map(heats$.getValue());
  if (next) {
    heats.set(editorId, next);
  } else {
    heats.delete(editorId);
  }
  heats$.next(heats);
};

/** Takes the shares off an editor, such as when its query runs again and they describe an older run. */
export const clearQueryProfileHeat = (editorId: string): void =>
  setQueryProfileHeat(editorId, undefined);

/** Re-renders when the shared heat of the editor changes, and not when that of another does. */
export const useQueryProfileHeat = (editorId?: string): QueryProfileHeat | undefined => {
  useObservable(
    useMemo(
      () => heats$.pipe(map((heats) => (editorId === undefined ? undefined : heats.get(editorId)))),
      [editorId]
    )
  );
  // Read now, not from the state of the subscription: when the id changes, that state still holds
  // the shares of the editor the reader had before, until the new subscription answers.
  return editorId === undefined ? undefined : heats$.getValue().get(editorId);
};
