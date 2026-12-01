/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useMemo } from 'react';
import { BehaviorSubject } from 'rxjs';
import { distinctUntilChanged, map } from 'rxjs';
import useObservable from 'react-use/lib/useObservable';
import type { QueryProfileHeat } from './query_profile_heat';

/**
 * The heat of the query most recently shown on each editor, kept for the page session so the profile
 * view and an editor, which are in different parts of the page, can share it. An editor is named by
 * the host, such as a Discover tab, so that one editor never shows or clears the shares of another.
 */
const heats$ = new BehaviorSubject<Readonly<Record<string, QueryProfileHeat>>>({});

export const setQueryProfileHeat = (editorId: string, next: QueryProfileHeat | undefined): void => {
  const others = Object.fromEntries(
    Object.entries(heats$.getValue()).filter(([id]) => id !== editorId)
  );
  heats$.next(next ? { ...others, [editorId]: next } : others);
};

/** Takes the shares off an editor, such as when its query runs again and they describe an older run. */
export const clearQueryProfileHeat = (editorId: string): void =>
  setQueryProfileHeat(editorId, undefined);

/** Re-renders when the shared heat of the editor changes, and not when that of another does. */
export const useQueryProfileHeat = (editorId?: string): QueryProfileHeat | undefined => {
  const heat$ = useMemo(
    () =>
      heats$.pipe(
        map((heats) => (editorId === undefined ? undefined : heats[editorId])),
        distinctUntilChanged()
      ),
    [editorId]
  );
  return useObservable(heat$, editorId === undefined ? undefined : heats$.getValue()[editorId]);
};
