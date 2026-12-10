/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useSyncExternalStore } from 'react';
import { BehaviorSubject } from 'rxjs';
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

const subscribe = (onChange: () => void): (() => void) => {
  const subscription = heats$.subscribe(onChange);
  return () => subscription.unsubscribe();
};

/**
 * The shared heat of the editor. It is right from the first render, even when the id changes, and
 * it renders again only when the heat of that editor changes, and not when that of another does.
 */
export const useQueryProfileHeat = (editorId?: string): QueryProfileHeat | undefined =>
  useSyncExternalStore(subscribe, () =>
    editorId === undefined ? undefined : heats$.getValue().get(editorId)
  );
